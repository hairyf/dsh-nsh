import type { DshStore } from "../../../../client/shared/app-store";
import type {
  QueuedMessage,
  RpcResult,
  TranscriptItem,
} from "../../../../client/shared/domain-types";
import { splitQuote, withoutAppNotes } from "../../../../client/shared/prompt-text";
import type { DraftImage } from "../../../../client/shared/prompt-images";
import { isSessionImage } from "../../../../client/shared/attachment-source";

export type Target = TranscriptItem | QueuedMessage;
export type Preview = RpcResult<"sessions/rewindPreview">;

// Resolve image references while the source message is still in the live projection.
export async function attachments(store: DshStore, sessionId: string, target: Target) {
  const recent = store.recentFiles(target.requestId);
  if (!("seq" in target)) return recent;
  const files = await Promise.all(target.attachments.map(async (file, index) => {
    const saved = recent[index];
    if (saved && saved.size === file.sizeBytes && (!saved.name || saved.name === file.name)) return saved;
    if (!isSessionImage(file)) return;
    const prefix = "data:" + file.mediaType + ";base64,";
    const src = await store.backend.sessionImage?.(sessionId, file.id).catch(() => undefined);
    if (!src?.startsWith(prefix)) return;
    return { mediaType: file.mediaType, name: file.name, size: file.sizeBytes, data: src.slice(prefix.length) };
  }));
  return files.filter((file): file is DraftImage => !!file);
}

export async function commit(store: DshStore, sessionId: string, target: Target, plan: Preview | null, both: boolean) {
  if (!("seq" in target)) {
    const { complete } = await store.requestAsync<RpcResult<"sessions/retractSteering">>(
      "sessions/retractSteering", { sessionId, id: target.id },
    );
    return { complete };
  }
  if (!plan) throw Error("preview");
  const result = await store.requestAsync<RpcResult<"sessions/rewindCommit">>("sessions/rewindCommit", {
    sessionId, token: plan.token, mode: both ? "both" : "conversation",
  });
  if (!result?.conversation?.rewound) throw Error("commit");
  return { complete: true, files: result.files };
}

export function refill(store: DshStore, text: string, files: DraftImage[], count: number) {
  if (!store.draft().trim()) {
    const { quote, body } = splitQuote(text);
    const separate = quote && !store.quotedText();
    if (separate) store.quotedText.set(quote);
    store.draft.set(separate ? body : withoutAppNotes(text));
  }
  store.focusRequest.update(value => value + 1);
  try {
    store.attachImages(files);
    return count > files.length;
  } catch {
    return true;
  }
}

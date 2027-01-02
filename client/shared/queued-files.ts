import type { QueuedMessage } from "./domain-types";
import type { connectBridge } from "./bridge";
import { validateAttachments, type DraftImage } from "./prompt-images";

export function queuedFile(block: QueuedMessage["attachments"][number], saved?: DraftImage) {
  if (!block || typeof block !== "object" || Array.isArray(block)) return null;
  const { type, attachment } = block;
  if (
    (type !== "image" && type !== "file") ||
    !attachment ||
    typeof attachment !== "object" ||
    Array.isArray(attachment)
  ) {
    return null;
  }
  const { bytes, name, attachmentId, mediaType } = attachment;
  if (typeof attachmentId !== "string" || !attachmentId || typeof bytes !== "number") return null;
  // DSH may re-encode a PNG as WebP. The local upload is the best editable original.
  if (saved && (saved.kind ?? "image") === type && (!saved.name || saved.name === name)) {
    return { attachmentId, file: { ...saved } };
  }
  const file: DraftImage = {
    data: "",
    name: typeof name === "string" ? name : undefined,
    kind: type === "file" ? "file" : undefined,
    mediaType: typeof mediaType === "string" ? mediaType : "application/octet-stream",
    size: bytes,
  };
  return { attachmentId, file };
}

// Queue receipts are single-use. Recover the original bytes before withdrawing a
// row so a new send can stage fresh uploads, including after a client restart.
export async function queuedFiles(
  row: QueuedMessage,
  sessionId: string,
  recent: readonly DraftImage[],
  request: ReturnType<typeof connectBridge>["requestAsync"],
): Promise<DraftImage[]> {
  const files = row.attachments.map((block, index) => {
    const file = queuedFile(block, recent[index]);
    if (!file) throw Error("attachment/invalid");
    return file;
  });
  validateAttachments(files.map(({ file }) => file));
  return Promise.all(
    files.map(async ({ file, attachmentId }) => {
      if (file.data) return file;
      const params = { sessionId, attachmentId, queueItemId: row.inboxId };
      if (file.kind === "file") {
        const result = await request<{ name: string; data: string }>("files/download", params);
        if (result.name !== file.name) throw Error("attachment/mismatch");
        file.data = result.data;
      } else {
        const url = await request<string>("sessions/attachment", params);
        const prefix = "data:" + file.mediaType + ";base64,";
        if (!url.startsWith(prefix)) throw Error("attachment/mismatch");
        file.data = url.slice(prefix.length);
      }
      if (atob(file.data).length !== file.size) throw Error("attachment/mismatch");
      return file;
    }),
  );
}

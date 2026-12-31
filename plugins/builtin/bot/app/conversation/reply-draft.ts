// Adapted from DS Bot a6b1ddc mobile/src/screens/chat/rows.ts (Apache-2.0).
// Copyright 2026 Fei2411 and the DS Bot contributors.
import { computed, signal, Storage } from "nsh";
import {
  pathToken,
  validateAttachments,
  type DraftImage,
} from "../../../../../client/shared/prompt-images";
import { uploadName } from "../../shared/uploads";
import { keyOf, type Message, type Page } from "../../shared/api";
import type { ChatProps } from "../contracts";
import { quoteReply } from "./conversation-rows";

// History is prepended to the same page. An older user row is not an echo,
// even if it wasn't in the window when the user pressed Send.
function journalSeq(item: Message, room: boolean) {
  const seq = item.seq ?? (room && item.kind === "user" ? Number(item.id) : NaN);
  return Number.isSafeInteger(seq) ? seq : -1;
}

function windowOf(page: Page, session: string) {
  const room = !!page.roomId;
  const counts = new Map<string, number>();
  const rows = [];
  let seq = -1, time = 0, tail = "";
  for (const item of page.items) {
    if (!room && item.sessionId && item.sessionId !== session) continue;
    const order = journalSeq(item, room);
    seq = Math.max(seq, order);
    time = Math.max(time, item.time ?? 0);
    const id = item.messageId ?? item.id ?? item.seq ?? item.time ?? item.text;
    const base = JSON.stringify([item.sessionId ?? session, item.kind, id]);
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    const key = count ? `${base}#${count}` : base;
    if (!item.live) tail = key;
    rows.push({ item, key, order, index: rows.length });
  }
  return { rows, baseline: { session, seq, time, tail, cursor: JSON.stringify(page.cursor ?? null) } };
}

type Baseline = ReturnType<typeof windowOf>["baseline"];
type Outgoing = { message: Message; from?: Baseline; timer?: number };

function sameMessage(item: Message, sent: Message) {
  const files = [...(item.fileRefs ?? []), ...(item.files ?? [])];
  const local = sent.fileRefs ?? [];
  return (
    !item.file &&
    !item.whole?.file &&
    (item.text ?? "").trim() === sent.text &&
    (item.imageRefs?.length ?? item.images ?? 0) === (sent.images ?? 0) &&
    files.length === local.length &&
    files.every((file, i) => file.name === local[i].name)
  );
}

// Acknowledgment may mean queued, not echoed. Bound the lifetime of an
// acknowledged overlay if the host never returns its journal entry.
const echoGrace = 120_000;
const drafts = new Map<string, ReturnType<typeof createDraft>>();
// The old plain-text key was shared across all sessions of a target. Only
// the first opened session may import it, even if navigation races storage.
const claimed = new Set<string>();
export function conversationDraft(chat: ChatProps, session: () => string) {
  const owner = [chat.scope, keyOf(chat.target)];
  return computed(() => {
    const id = session();
    return newDraft(
      "ds-bot.draft.v2." + JSON.stringify([...owner, id]),
      id ? "ds-bot.draft." + JSON.stringify(owner) : undefined,
    );
  });
}

export function newDraft(key: string, legacyKey?: string) {
  const draft = drafts.get(key) ?? createDraft(key, legacyKey);
  drafts.set(key, draft);
  return draft;
}

function createDraft(key: string, legacyKey?: string) {
  const text = signal(""), sending = signal(false), saveFailed = signal(false);
  const quotes = signal<{ text: string }[]>([]);
  const images = signal<DraftImage[]>([]);
  const uploading = signal(false);
  let transfer: AbortController | undefined;
  function cancelUpload() {
    transfer?.abort();
  }
  function attachImages(files: DraftImage[]) {
    if (sending() || !files.length) return;
    const next = [...images(), ...files];
    validateAttachments(next);
    let bytes = files.reduce((n, file) => n + file.size, 0);
    for (const draft of drafts.values()) for (const file of draft.images()) bytes += file.size;
    if (bytes > 32 * 1024 * 1024) throw Error("image/memory");
    attempt = "";
    images.set(next);
  }
  function removeImage(index: number) {
    if (!images()[index]) return;
    cancelUpload();
    attempt = "";
    images.set(images().filter((_, i) => i !== index));
  }
  let touched = false, textVersion = 0, attempt = "", destination = "", writes = Promise.resolve();
  const legacy = legacyKey && !claimed.has(legacyKey) ? legacyKey : undefined;
  if (legacy) claimed.add(legacy);
  function save() {
    touched = true;
    attempt = "";
    const value = JSON.stringify({ text: text(), quotes: quotes().map(q => q.text) });
    writes = writes.then(() => Storage.setItem(key, value))
      .then(() => { saveFailed.set(false); }, () => { saveFailed.set(true); });
  }
  async function restore() {
    const raw = await Storage.getItem(key);
    if (raw && !touched) {
      const data = JSON.parse(raw);
      if (typeof data?.text !== "string" || !Array.isArray(data.quotes) ||
          !data.quotes.every((q: unknown) => typeof q === "string" && q.trim())) throw Error("Invalid draft");
      text.set(data.text);
      quotes.set(data.quotes.map((text: string) => ({ text })));
    }
    if (!legacy) return;
    const previous = await Storage.getItem(legacy);
    if (!previous) return;
    if (!raw && !touched) {
      text.set(previous);
      save();
    }
    await writes;
    if (!saveFailed()) await Storage.removeItem(legacy);
  }
  void restore().catch(() => { saveFailed.set(true); });
  function edit(value: string) {
    if (text() === value) return;
    textVersion++;
    text.set(value);
    save();
  }
  function quote(source: string) {
    if (!source.trim()) return;
    quotes.set([...quotes(), { text: source }]);
    save();
  }
  function removeQuote(index: number) {
    quotes.set(quotes().filter((_, i) => i !== index));
    save();
  }

  const outbox = new Map<string, Outgoing>();
  const consumed = new Set<string>();
  const revision = signal(0);
  let latest: Baseline | undefined;
  function remove(request: string) {
    clearTimeout(outbox.get(request)?.timer);
    outbox.delete(request);
    if (!outbox.size) consumed.clear();
  }

  // Project synchronously, without writing signals in the caller's computed.
  // Only sends, failures and expiry invalidate the projection independently.
  function project(page: Page | undefined, fallback = ""): Page | undefined {
    revision();
    if (!page) return;
    const session = page.sessionId || page.roomId || fallback;
    const { rows, baseline } = windowOf(page, session);
    latest = baseline;
    if (!outbox.size) return page;
    const users = rows.filter(({ item }) => item.kind === "user" && !item.via);
    // Reserve identified echoes before attempting any text matches.
    for (const { item, key } of users) {
      if (item.requestId && outbox.get(item.requestId)?.message.sessionId === session) {
        consumed.add(key);
        remove(item.requestId);
      }
    }
    const local: Message[] = [];
    for (const [request, { message, from }] of outbox) {
      if (message.sessionId !== session) continue;
      const anchor = from?.tail ? rows.findIndex((row) => row.key === from.tail) : -1;
      const echo =
        from &&
        users.find((row) => {
          const { item, key, order } = row;
          if (item.requestId || consumed.has(key) || !sameMessage(item, message)) return false;
          if (row.index <= anchor) return false;
          if (order >= 0 && from.seq >= 0) return order > from.seq;
          if (item.time && from.time && item.time !== from.time) return item.time > from.time;
          // No comparable journal position: only trust an append to the known
          // window, never a replacement page or a history-only prepend.
          return from.cursor === baseline.cursor && (!from.tail || anchor >= 0);
        });
      if (echo) {
        consumed.add(echo.key);
        remove(request);
      } else local.push(message);
    }
    return local.length ? { ...page, items: [...page.items, ...local] } : page;
  }

  async function send(api: Pick<ChatProps["api"], "send">, session: string) {
    const submitted = quotes();
    const selected = images();
    const folders = selected.flatMap((file) => (file.directory ? [pathToken(file.directory)] : []));
    const items = selected.filter((file) => !file.directory);
    const body = [...submitted.map((q) => quoteReply(q.text)), text().trim(), ...folders]
      .filter(Boolean)
      .join("\n\n");
    if (!session || sending() || (!body && !items.length)) return;
    if (session !== destination) attempt = "";
    destination = session;
    attempt ||= `nsh-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const request = attempt;
    const submittedVersion = textVersion;
    const entry: Outgoing = {
      message: {
        kind: "user",
        text: body,
        sessionId: session,
        requestId: request,
        id: request,
        time: Date.now(),
        ...(items.length
          ? {
              images: items.filter((file) => !file.kind).length,
              fileRefs: items
                .filter((file) => file.kind === "file")
                .map((file) => ({ name: uploadName(file), bytes: file.size })),
            }
          : {}),
      },
      from: latest?.session === session ? latest : undefined,
    };
    outbox.set(request, entry);
    sending.set(true);
    revision.update(n => n + 1);
    let confirmed = false;
    const controller = items.length ? new AbortController() : undefined;
    const ready = () => {
      transfer = undefined;
      uploading.set(false);
    };
    try {
      if (controller) {
        transfer = controller;
        uploading.set(true);
        await api.send(session, body, request, { items, signal: controller.signal, ready });
      } else await api.send(session, body, request);
      confirmed = true;
      if (outbox.has(request)) entry.timer = setTimeout(() => {
        remove(request);
        revision.update(n => n + 1);
      }, echoGrace);
    } catch (error) {
      // A journal echo can beat a lost acknowledgment. Never turn a
      // delivered message back into a retryable draft in that case.
      if (outbox.has(request)) {
        remove(request);
        revision.update(n => n + 1);
        if (!controller?.signal.aborted) throw error;
        return;
      }
      confirmed = true;
    } finally {
      if (controller) ready();
      if (confirmed) {
        // Keep any new input (including dictation) or newly added quote, even
        // when it has the very same contents as a submitted one.
        if (textVersion === submittedVersion) text.set("");
        quotes.set(quotes().filter((q) => !submitted.includes(q)));
        if (selected.length) images.set(images().filter((file) => !selected.includes(file)));
        save();
      }
      sending.set(false);
    }
  }
  return {
    text,
    quotes,
    images,
    attachImages,
    removeImage,
    uploading,
    cancelUpload,
    sending,
    saveFailed,
    send,
    edit,
    quote,
    removeQuote,
    project,
  };
}

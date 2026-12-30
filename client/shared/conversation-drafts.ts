import { signal, type Signal, type StorageModule } from "nsh";
import type { DraftComment } from "./draft-comments";
import type { DraftImage } from "./prompt-images";

export type DraftStorage = Pick<StorageModule, "getItem" | "setItem" | "removeItem">;
type Draft = {
  text: string;
  quote: string | null;
  comments: readonly DraftComment[];
  images: readonly DraftImage[];
};
const empty = (): Draft => ({ text: "", quote: null, comments: [], images: [] });
const storageKey = (key: string) => "classic.draft.v1:" + key;

// Only the fields rendered by the composer may cross the storage boundary.
// In particular, never serialize a clipboard object, upload receipt or retry.
function comment(item: DraftComment): DraftComment {
  const { text, comment } = item;
  if (typeof text !== "string" || typeof comment !== "string") throw Error();
  if (item.kind === "browser" && typeof item.title === "string" && typeof item.url === "string")
    return { kind: "browser", text, comment, title: item.title, url: item.url };
  if (
    item.kind === "code" &&
    typeof item.path === "string" &&
    Number.isSafeInteger(item.start) &&
    Number.isSafeInteger(item.end) &&
    (item.side === undefined || item.side === "old" || item.side === "new") &&
    (item.scope === undefined || typeof item.scope === "string")
  ) {
    const { path, start, end, side, scope } = item;
    return { kind: "code", text, comment, path, start, end, side, scope };
  }
  throw Error();
}

function readDraft(raw: string): Draft {
  const { text, quote, comments } = JSON.parse(raw) as Draft;
  if (
    typeof text !== "string" ||
    (quote !== null && typeof quote !== "string") ||
    !Array.isArray(comments)
  )
    throw Error();
  return { text, quote, comments: comments.map(comment), images: [] };
}

function privateContent(text: string) {
  return (
    /^\s*\/(?:login|connect|config-import|hosted-share|share|feedback)(?:\s|$)/i.test(text) ||
    /\bdshgo:\/\/pair\?|\bdata:[^,\s]*;base64,|:\/\/[^/\s:@]+:[^/\s@]+@/i.test(text) ||
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\bbearer\s+\S|\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/i.test(
      text,
    ) ||
    /\b(?:sk-|gh[pousr]_|github_pat_|glpat-|npm_|hf_|xox[abprs]-|[sr]k_live_|whsec_|AKIA|ASIA|AIza)[\w-]{10,}/.test(
      text,
    ) ||
    /(?:password|passwd|(?:api|access|private)[_-]?key|token|secret|authorization)["']?\s*[:=]\s*\S/i.test(
      text,
    )
  );
}

export function conversationDrafts(
  storage: DraftStorage | undefined,
  secret: () => boolean,
  warn: (reason: "read" | "write") => void,
) {
  const text = signal(""),
    quote = signal<string | null>(null);
  const comments = signal<readonly DraftComment[]>([]);
  const images = signal<readonly DraftImage[]>([]);
  const cache = new Map<string, Draft>();
  const moved = new WeakSet<Draft>();
  const moving = new Map<string, { previous: string; cleared: Draft }>();
  let active = "",
    reading = 0,
    writingFailed = false;

  function display(value: Draft) {
    text.set(value.text);
    quote.set(value.quote);
    comments.set(value.comments);
    images.set(value.images);
  }

  // NSH guarantees call order. Submit each edit immediately, including clears,
  // so restoring a draft never depends on a timer, a session switch or exit.
  async function persist(key: string, value: Draft, sensitive = false) {
    if (!storage || privateContent(key)) return;
    try {
      const { text, quote } = value;
      const comments = value.comments.map(comment);
      if (
        (!text && !quote && !comments.length) ||
        sensitive ||
        privateContent(text) ||
        privateContent(quote ?? "") ||
        comments.some((c) =>
          Object.values(c).some((v) => typeof v === "string" && privateContent(v)),
        )
      )
        await storage.removeItem(storageKey(key));
      else await storage.setItem(storageKey(key), JSON.stringify({ text, quote, comments }));
      writingFailed = false;
      finishMove(key);
    } catch {
      if (!writingFailed) warn("write");
      writingFailed = true;
    }
  }

  function finishMove(key: string) {
    const move = moving.get(key);
    if (!move) return;
    moving.delete(key);
    if (cache.get(move.previous) === move.cleared) void persist(move.previous, move.cleared);
  }

  function editable<T>(field: Signal<T>, save = true): Signal<T> {
    function set(next: T) {
      field.set(next);
      const value = { text: text(), quote: quote(), comments: comments(), images: images() };
      cache.set(active, value);
      if (save) void persist(active, value, secret());
    }
    return Object.assign(() => field(), { set, update: (fn: (value: T) => T) => set(fn(field())) });
  }

  async function restore(key: string) {
    if (!storage || privateContent(key)) return;
    const attempt = ++reading;
    try {
      const raw = await storage.getItem(storageKey(key));
      // The user may have typed, cleared, sent, or moved the draft during I/O.
      if (!raw || attempt !== reading || active !== key || cache.has(key)) return;
      const value = readDraft(raw);
      cache.set(key, value);
      display(value);
    } catch {
      if (attempt === reading && active === key && !cache.has(key)) warn("read");
    }
  }

  function open(key: string, carry = false, initialText?: string) {
    const previous = active;
    active = key;
    if (carry && previous !== key) {
      const value: Draft = {
        text: text(),
        quote: quote(),
        comments: comments(),
        images: images(),
      };
      cache.set(key, value);
      const cleared = empty();
      moved.add(cleared);
      cache.set(previous, cleared);
      // A first prompt may fail after the host has allocated a session ID.
      // Keep its original copy until the new one is durable, and never erase
      // a fresh draft entered back in the workspace during the move.
      if (storage) moving.set(key, { previous, cleared });
      void persist(key, value, secret());
      return;
    }
    const saved = cache.get(key);
    if (saved && !moved.has(saved)) {
      display(saved);
      return;
    }
    display({ ...empty(), text: initialText ?? "" });
    if (!saved) void restore(key);
  }

  function clear() {
    const value = empty();
    cache.set(active, value);
    display(value);
    void persist(active, value);
    // A synchronous send can complete before the move's write resolves.
    finishMove(active);
  }

  function command(run: () => boolean) {
    const key = active,
      submitted = cache.get(key);
    const ok = run();
    if (ok && submitted?.text && cache.get(key) === submitted) {
      const next = { ...submitted, text: "" };
      cache.set(key, next);
      if (key === active) text.set("");
      void persist(key, next);
    }
    return ok;
  }

  function otherImageBytes() {
    let bytes = 0;
    for (const [key, value] of cache)
      if (key !== active) for (const image of value.images) bytes += image.size;
    return bytes;
  }

  return {
    draft: editable(text),
    quotedText: editable(quote),
    draftComments: editable(comments),
    draftImages: editable(images, false),
    open,
    clear,
    command,
    otherImageBytes,
  };
}

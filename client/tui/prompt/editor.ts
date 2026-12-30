import type { Mention } from "../../shared/mentions";
export { mentionAtCaret, type Mention } from "../../shared/mentions";
import { pathToken } from "../../shared/prompt-images";
export { pathToken };

// Offsets crossing the native Input boundary are UTF-16 offsets, not terminal cells.
export interface Range { start: number; end: number }
export interface Draft {
  text: string;
  selection: Range;
  block: Range | null;
}

export const caret = (at: number): Range => ({ start: at, end: at });
export const draftOf = (text: string, at = text.length): Draft => ({ text, selection: caret(at), block: null });
export const isBigInput = (text: string) => text.length >= 600 || text.split("\n").length >= 6;

// oxlint-disable-next-line no-control-regex -- Win32 input records start with ESC [.
const winRecord = /\x1b\[\d*(?:;\d*){5}_/gu;
// oxlint-disable-next-line no-control-regex -- exclude complete records when cleaning a partial tail.
const winTail = /(?<![\x1b\p{L}\p{N}])\[\d*(?:;\d*){5}_/gu;
// oxlint-disable-next-line no-control-regex -- strip OSC, CSI, and character set selectors as complete sequences.
const controlSequence = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[()][0-9A-Za-z]/gu;

export function sanitizeEditableText(text: string): string {
  if (!/(?!\n)\p{Cc}/u.test(text)) return text;
  return (
    text
      .replace(winRecord, "")
      .replace(controlSequence, "")
      .replace(/\r\n?/gu, "\n")
      .replace(/\t/gu, "        ")
      // oxlint-disable-next-line no-control-regex -- strip C0 except LF, DEL and CSI, preserving other C1 bytes.
      .replace(/[\x00-\x08\x0b-\x1f\x7f\x9b]/gu, "")
  );
}

export function sanitizePastedText(text: string): string {
  // oxlint-disable-next-line no-control-regex -- bracketed paste markers are ESC [ 200 ~ and ESC [ 201 ~.
  const raw = text.replace(/\x1b\[20[01]~/gu, "");
  // A printable record-shaped tail is user data unless this same paste carried
  // a full Win32 input record. Remove complete records before examining tails.
  return sanitizeEditableText(raw.match(winRecord) ? raw.replace(winRecord, "").replace(winTail, "") : raw);
}

export function replaceSelection(draft: Draft, insert: string, fold = false): Draft {
  const { text, selection: { start, end }, block } = draft;
  const next = draftOf(text.slice(0, start) + insert + text.slice(end), start + insert.length);
  const delta = insert.length - (end - start);
  if (fold && isBigInput(insert)) next.block = { start, end: start + insert.length };
  else if (block && end <= block.start) next.block = { start: block.start + delta, end: block.end + delta };
  else if (block && start >= block.end) next.block = block;
  return next;
}

// The folded run is one native object-replacement character. A separate chip
// draws its preview. Only this projection sees the placeholder; sends, undo,
// history and the expanded editor always read the original, unabridged draft.
export function projectedText(text: string, block: Range | null): string {
  return block ? text.slice(0, block.start) + "▣" + text.slice(block.end) : text;
}

export function project(draft: Draft): Draft {
  const { text, selection, block } = draft;
  if (!block) return draft;
  const { start, end } = block;
  const at = (i: number) => i <= start ? i : Math.max(start + 1, i - end + start + 1);
  return {
    text: projectedText(text, block),
    selection: { start: at(selection.start), end: at(selection.end) }, block: null,
  };
}

export function sourceRange(range: Range, block: Range | null): Range {
  if (!block) return range;
  const at = (i: number) => i <= block.start ? i : i + block.end - block.start - 1;
  return { start: at(range.start), end: at(range.end) };
}

// NSH reports ChangeText followed by SelectionChange. A selection has no edit
// count, so echoing it to the field can move the caret behind newer keystrokes.
// Keep both reports local. Only commands and rewritten text need a native move.
export function editorSelection(remember: (range: Range) => void, move: (range: Range) => void) {
  function set(next: Draft, nativeValue?: string) {
    remember(next.selection);
    const visible = project(next);
    if (visible.text !== nativeValue) move(visible.selection);
  }
  function observe(current: Draft, range: Range) {
    const next = sourceRange(range, current.block);
    if (next.end > current.text.length || (next.start === current.selection.start && next.end === current.selection.end)) return;
    remember(next);
  }
  return { set, observe };
}

export function nativeEdit(draft: Draft, value: string): Draft {
  const before = project(draft);
  if (before.text === value) return draft;
  let lo = 0;
  let hi = before.text.length;
  let end = value.length;
  // Anchor repeated characters to the pre-edit selection, so inserting a
  // second identical character at the start keeps the caret there.
  while (lo < before.selection.start && lo < end && before.text[lo] === value[lo]) lo++;
  while (hi > before.selection.end && end > lo && before.text[hi - 1] === value[end - 1]) { hi--; end--; }
  const selection = sourceRange({ start: lo, end: hi }, draft.block);
  return replaceSelection({ ...draft, selection }, sanitizeEditableText(value.slice(lo, end)));
}

export function erase(draft: Draft, target: "start" | "end" | "word"): Draft {
  const { text, selection, block } = draft;
  if (selection.start !== selection.end) return replaceSelection(draft, "");
  const at = selection.start;
  const lo = block && at >= block.end ? block.end : 0;
  const hi = block && at <= block.start ? block.start : text.length;
  let start = at;
  let end = at;
  if (target === "word") {
    while (start > lo && /\s/u.test(text[start - 1])) start--;
    while (start > lo && !/\s/u.test(text[start - 1])) start--;
  } else if (target === "start") {
    while (start > lo && text[start - 1] !== "\n") start--;
  } else {
    while (end < hi && text[end] !== "\n") end++;
  }
  return replaceSelection({ ...draft, selection: { start, end } }, "");
}

export function completeMention(text: string, mention: Mention, path: string, directory: boolean): Draft {
  const body = directory ? path.replace(/[\\/]+$/u, "") + "/" : path;
  const token = pathToken(body) + mention.suffix + (directory ? "" : " ");
  const at = mention.start + token.length - (directory && /\s/u.test(body) ? 1 + mention.suffix.length : 0);
  return draftOf(text.slice(0, mention.start) + token + text.slice(mention.end), at);
}

export function pastedPaths(uris: readonly string[]): string {
  const tokens: string[] = [];
  for (const uri of uris) {
    if (!uri.startsWith("file://")) continue;
    let path = uri.slice(7);
    try { path = decodeURIComponent(path); } catch { continue; }
    if (/^\/[a-z]:\//iu.test(path)) path = path.slice(1);
    else if (!path.startsWith("/")) path = "//" + path;
    if (path && !/["\r\n]/u.test(path)) tokens.push(pathToken(path));
  }
  return tokens.join(" ");
}

type UndoEntry = { draft: Draft; kind: string; at: number; after: number };

export function undoStack() {
  const entries: UndoEntry[] = [];
  let chars = 0;
  function push(before: Draft, next: Draft, group = false, now = Date.now()) {
    if (before.text === next.text) return;
    const delta = next.text.length - before.text.length;
    const pos = before.selection.start;
    const after = next.selection.start;
    const from = Math.min(pos, after);
    const part = (delta > 0 ? next.text : before.text).slice(from, from + Math.abs(delta));
    const direction = delta > 0 ? "insert" : after < pos ? "backspace" : "delete";
    const kind = group && delta !== 0 && pos === before.selection.end && !before.block && !next.block && !part.includes("\n")
      ? direction + (/^[\p{L}\p{N}_]+$/u.test(part) ? ":word" : /^ +$/u.test(part) ? ":space" : ":symbol") : "";
    const last = entries[entries.length - 1];
    if (kind && last && last.kind === kind && pos === last.after && now - last.at <= 700) {
      last.at = now;
      last.after = after;
      return;
    }
    entries.push({ draft: before, kind, at: now, after });
    chars += before.text.length;
    while (entries.length > 100 || chars > 1_000_000) chars -= entries.shift()!.draft.text.length;
  }
  function pop() {
    const prior = entries.pop();
    if (prior) chars -= prior.draft.text.length;
    return prior?.draft;
  }
  function clear() { entries.length = 0; chars = 0; }
  return { push, pop, clear };
}

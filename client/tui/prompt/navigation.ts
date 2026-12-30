import type { Draft } from "./editor";

export type Direction = -1 | 1;
export type PromptMenu = "history" | "files" | "commands" | null;

// The shell/host owns exit; an idle empty draft must not consume Ctrl+C/D.
export function interruptTarget(draft: Draft, running: boolean, key: "c" | "d") {
  if (key === "c" && draft.selection.start !== draft.selection.end) return "copy";
  if (running) return "stop";
  if (key === "d" || !draft.text) return "host";
  return "clear";
}

// NSH owns movement inside a multiline field (including IME, native selection
// and grapheme shaping). Consume only a boundary key or a menu navigation key.
// The folded run is one atomic row in PromptInput, even when its projection is
// a single glyph in the middle of a native line.
export function arrowTarget(
  draft: Draft, step: Direction, menu: PromptMenu, walking: boolean,
): "menu" | "history" | "native" | number {
  if (menu === "history" || (menu === "files" && !walking)) return "menu";
  const { text, selection: { start, end }, block } = draft;
  if (start !== end) return "native";
  if (step < 0) {
    const tail = block && start >= block.end;
    if (start > 0 && text.lastIndexOf("\n", start - 1) >= (tail ? block.end : 0)) return "native";
    if (tail) return block.start;
  } else {
    const head = block && start <= block.start;
    const newline = text.indexOf("\n", start);
    if (newline !== -1 && (!head || newline < block.start)) return "native";
    if (head) return block.end;
  }
  // Recalling `/model` or `@file` must not trap Down in the reopened popup.
  return menu === "commands" && !walking ? "menu" : "history";
}

export function motionTarget(draft: Draft, motion: "home" | "end" | "previous" | "next"): number {
  const { text, selection: { start, end }, block } = draft;
  const lo = block && start >= block.end ? block.end : 0;
  const hi = block && end <= block.start ? block.start : text.length;
  if (motion === "home") return start === 0 ? 0 : Math.max(lo, text.lastIndexOf("\n", start - 1) + 1);
  if (motion === "end") {
    const line = text.indexOf("\n", end);
    return line < 0 ? hi : Math.min(hi, line);
  }
  // Readline uses whitespace, not punctuation or ICU words. Collapse a
  // selection first; the following press moves to the next word boundary.
  if (motion === "previous") {
    if (start !== end) return start;
    if (block && start === block.end) return block.start;
    let pos = start;
    while (pos > lo && /\s/u.test(text[pos - 1])) pos--;
    while (pos > lo && !/\s/u.test(text[pos - 1])) pos--;
    return pos;
  }
  if (start !== end) return end;
  if (block && end === block.start) return block.end;
  let pos = end;
  while (pos < hi && !/\s/u.test(text[pos])) pos++;
  while (pos < hi && /\s/u.test(text[pos])) pos++;
  return pos;
}

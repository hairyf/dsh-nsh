import type { EditorPosition, EditorSelection } from "nsh/base";
import type { DshStore } from "../../../shared/app-store";
import type { Range } from "../prompt/editor";

// The Editor counts UTF-16 columns on *logical* lines. The prompt owns a
// UTF-16 range in its folded projection. Soft wrapping and cell positions stay
// entirely native, including for emoji and wide characters.
export function promptDocument(text: string) {
  const starts = [0];
  for (let newline = text.indexOf("\n"); newline >= 0; newline = text.indexOf("\n", newline + 1)) {
    starts.push(newline + 1);
  }
  function position(offset: number): EditorPosition {
    const at = Math.max(0, Math.min(offset, text.length));
    let line = 0;
    let end = starts.length;
    while (line + 1 < end) {
      const mid = Math.floor((line + end) / 2);
      if (starts[mid] <= at) line = mid;
      else end = mid;
    }
    return { line, column: at - starts[line] };
  }
  function offset({ line, column }: EditorPosition) {
    if (line >= starts.length) return text.length;
    const end = line + 1 < starts.length ? starts[line + 1] - 1 : text.length;
    return Math.min(end, starts[line] + column);
  }
  function range({ anchor, head }: EditorSelection): Range {
    const a = offset(anchor);
    const b = offset(head);
    return { start: Math.min(a, b), end: Math.max(a, b) };
  }
  function selection({ start, end }: Range): EditorSelection {
    return { anchor: position(start), head: position(end) };
  }
  return { lines: starts.length, position, range, selection };
}

// Use the measured chat pane, not the terminal width: the side panel can
// resize independently while the same editor and selection remain mounted.
export function promptEdges(columns: number) {
  const rule = "─".repeat(Math.max(0, columns - 2));
  return { top: `╭${rule}╮`.slice(0, columns), bottom: `╰${rule}╯`.slice(0, columns) };
}

export function stopTurn(store: DshStore) {
  const sessionId = store.activeSessionId();
  if (!sessionId || !store.transcript().running) return;
  store.call("sessions/cancel", { sessionId });
  store.refreshActiveTranscript();
}

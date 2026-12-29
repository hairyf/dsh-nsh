import type { JSX, TextStyle } from "nsh";
import type { DshStore } from "../shared/app-store";
import { terminalExtensions } from "../../plugins/registry/tui";

type TerminalStyle = { bold: string; muted: string; line: TextStyle };
export interface TerminalAction {
  beforeSend?(): void;
  terminal?(
    store: DshStore,
    blocked: () => boolean,
    insert: (text: string) => void,
    style: TerminalStyle,
  ): JSX.Element;
}
export interface TerminalOverlayProps {
  store: DshStore;
  rows: () => number;
  onClose: () => void;
}
export function beforeSend() {
  for (const extension of terminalExtensions) extension.beforeSend?.();
}
export function terminalActions(
  store: DshStore,
  blocked: () => boolean,
  insert: (text: string) => void,
  style: TerminalStyle,
) {
  return terminalExtensions.map((e) => e.terminal?.(store, blocked, insert, style));
}

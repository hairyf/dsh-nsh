import type { JSX, TextStyle } from "nsh";
import type { DshStore } from "../shared/app-store";
import { terminalExtensions } from "../../plugins/registry/tui";
import type { ComposerEditor } from "./actions";

type TerminalStyle = { bold: string; muted: string; line: TextStyle };
export interface TerminalAction {
  beforeSend?(): void;
  terminal?(
    store: DshStore,
    editor: ComposerEditor,
    style: TerminalStyle,
  ): { active(): boolean; cancel(): void; render(): JSX.Element };
}
export interface TerminalOverlayProps {
  store: DshStore;
  rows: () => number;
  onClose: () => void;
}
export function beforeSend() {
  for (const extension of terminalExtensions) extension.beforeSend?.();
}
export function terminalActions(store: DshStore, editor: ComposerEditor, style: TerminalStyle) {
  const actions = terminalExtensions.flatMap((e) => e.terminal?.(store, editor, style) ?? []);
  return {
    active: () => actions.some((action) => action.active()),
    cancel: () => actions.find((action) => action.active())?.cancel(),
    render: () => actions.map((action) => action.render()),
  };
}

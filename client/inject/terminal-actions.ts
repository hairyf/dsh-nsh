import { computed, untracked, type JSX, type TextStyle } from "nsh";
import type { DshStore } from "../shared/app-store";
import type { TerminalCommand } from "../registry/terminal";
import { terminalExtensions } from "./dynamic";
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
export interface TerminalOverlay {
  name: TerminalCommand | `plugin:${string}`;
  render: (props: TerminalOverlayProps) => JSX.Element;
}
export function beforeSend(store: DshStore) {
  for (const extension of terminalExtensions.entries(store)) extension.beforeSend?.();
}
export function terminalActions(store: DshStore, editor: ComposerEditor, style: TerminalStyle) {
  const actions = computed(() => {
    const extensions = terminalExtensions.entries(store);
    return untracked(() => extensions.flatMap((e) => e.terminal?.(store, editor, style) ?? []));
  });
  return {
    active: () => actions().some((action) => action.active()),
    cancel: () =>
      actions()
        .find((action) => action.active())
        ?.cancel(),
    render: () => actions().map((action) => action.render()),
  };
}

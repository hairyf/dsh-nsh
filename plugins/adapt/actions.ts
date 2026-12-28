import type { IconName } from "../../client/components/gallery-ui";
import type { JSX, TextStyle, ViewStyle } from "nsh";
import type { DshStore } from "../../client/shared/app-store";
import type { OverlayKind, QueuedMessage, TranscriptItem } from "../../client/shared/domain-types";
import { rewindActions } from "./dsh-rewind/action";
import { RewindPicker } from "./dsh-rewind/tui/picker";
import { speechActions } from "./speech/actions";

type MenuAction = (props: { icon: IconName; label: string; run: () => void }) => JSX.Element;
type Action = { active(): boolean; render(): JSX.Element };
type ComposerAction = Action & { width(): number; cancel(): void };
type TerminalStyle = { bold: string; muted: string; line: TextStyle };
// An editor can own a draft independently of the host's current transcript.
export interface ComposerEditor {
  testID: string;
  blocked(): boolean;
  owner(): string;
  value(): string;
  change(value: string): void;
}
export interface ActionExtension {
  watch?(store: DshStore): void;
  beforeSend?(): void;
  composer?(store: DshStore, editor: ComposerEditor): ComposerAction;
  message?(
    store: DshStore,
    item: () => TranscriptItem,
    button: () => ViewStyle,
  ): Action & { menu?(action: MenuAction): JSX.Element };
  pending?(store: DshStore, prompt: () => QueuedMessage): JSX.Element;
  terminal?(
    store: DshStore,
    blocked: () => boolean,
    insert: (text: string) => void,
    style: TerminalStyle,
  ): JSX.Element;
}

const extensions: readonly ActionExtension[] = [rewindActions, speechActions];
export interface TerminalOverlayProps {
  store: DshStore;
  rows: () => number;
  onClose: () => void;
}
export const terminalOverlays: Partial<Record<NonNullable<OverlayKind>, (props: TerminalOverlayProps) => JSX.Element>> = {
  rewind: RewindPicker,
};
export function watchActions(store: DshStore) {
  for (const extension of extensions) extension.watch?.(store);
}
export function beforeSend() {
  for (const extension of extensions) extension.beforeSend?.();
}
function group(actions: Action[]) {
  return {
    active: () => actions.some((a) => a.active()),
    render: () => actions.map((a) => a.render()),
  };
}
export function composerActions(store: DshStore, editor: ComposerEditor) {
  const actions = extensions.flatMap((e) => e.composer?.(store, editor) ?? []);
  return {
    ...group(actions),
    width: () => actions.reduce((width, action) => width + action.width(), 0),
    cancel: () => actions.find((a) => a.active())?.cancel(),
  };
}
export function messageActions(
  store: DshStore,
  item: () => TranscriptItem,
  button: () => ViewStyle,
) {
  const actions = extensions.flatMap((e) => e.message?.(store, item, button) ?? []);
  return { ...group(actions), menu: (action: MenuAction) => actions.map((a) => a.menu?.(action)) };
}
export function pendingActions(store: DshStore, prompt: () => QueuedMessage) {
  return extensions.map((extension) => extension.pending?.(store, prompt));
}
export function terminalActions(
  store: DshStore,
  blocked: () => boolean,
  insert: (text: string) => void,
  style: TerminalStyle,
) {
  return extensions.map((e) => e.terminal?.(store, blocked, insert, style));
}

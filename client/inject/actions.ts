import type { IconName } from "../components/gallery-ui";
import type { JSX, ViewStyle } from "nsh";
import type { DshStore } from "../shared/app-store";
import type { QueuedMessage, TranscriptItem } from "../shared/domain-types";
import { extensions } from "../../plugins/registry/actions";
import { computed, effect, untracked } from "nsh";
import { dynamicActions } from "./dynamic";
type MenuAction = (props: { icon: IconName; label: string; run: () => void }) => JSX.Element;
type Action = { active(): boolean; render(): JSX.Element };
type ComposerAction = Action & { width(): number; cancel(): void };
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
}

export function watchActions(store: DshStore) {
  for (const extension of extensions) extension.watch?.(store);
  effect(() => {
    const actions = dynamicActions.entries();
    untracked(() => {
      for (const action of actions) action.watch?.(store);
    });
  });
}
export function beforeSend() {
  for (const extension of extensions) extension.beforeSend?.();
  for (const extension of dynamicActions.entries()) extension.beforeSend?.();
}
function group(actions: () => Action[]) {
  return {
    active: () => actions().some((a) => a.active()),
    render: () => actions().map((a) => a.render()),
  };
}
function createActions<T>(create: (extension: ActionExtension) => T | undefined) {
  const builtins = extensions.flatMap((e) => create(e) ?? []);
  return computed(() => {
    const dynamic = dynamicActions.entries();
    return [...builtins, ...untracked(() => dynamic.flatMap((e) => create(e) ?? []))];
  });
}
export function composerActions(store: DshStore, editor: ComposerEditor) {
  const actions = createActions((e) => e.composer?.(store, editor));
  return {
    ...group(actions),
    width: () => actions().reduce((width, action) => width + action.width(), 0),
    cancel: () =>
      actions()
        .find((a) => a.active())
        ?.cancel(),
  };
}
export function messageActions(
  store: DshStore,
  item: () => TranscriptItem,
  button: () => ViewStyle,
) {
  const actions = createActions((e) => e.message?.(store, item, button));
  return {
    ...group(actions),
    menu: (action: MenuAction) => actions().map((a) => a.menu?.(action)),
  };
}
export function pendingActions(store: DshStore, prompt: () => QueuedMessage) {
  return [...extensions, ...dynamicActions.entries()].map((extension) =>
    extension.pending?.(store, prompt),
  );
}

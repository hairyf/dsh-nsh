import type { IconName } from "../components/gallery-ui";
import type { JSX, ViewStyle } from "nsh";
import type { DshStore } from "../shared/app-store";
import type { QueuedMessage, TranscriptItem } from "../shared/domain-types";
import { cleanup, computed, untracked } from "nsh";
import { registry } from "./dynamic";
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
  pending?(store: DshStore, prompt: () => QueuedMessage, button: () => ViewStyle): JSX.Element;
}

export function watchActions(store: DshStore, item: ActionExtension, order: number) {
  item.watch?.(store);
  cleanup(readyActions.add(item, store, order));
}
const readyActions = registry<ActionExtension>();
export function beforeSend(store: DshStore) {
  for (const extension of readyActions.entries(store)) extension.beforeSend?.();
}
function group(actions: () => Action[]) {
  return {
    active: () => actions().some((a) => a.active()),
    render: () => actions().map((a) => a.render()),
  };
}
function createActions<T>(
  store: DshStore,
  kind: "composer" | "message",
  create: (extension: ActionExtension) => T | undefined,
) {
  const entries = computed(
    () => readyActions.entries(store).filter((extension) => extension[kind]),
    {
      equals: (a, b) => a.length === b.length && a.every((entry, index) => entry === b[index]),
    },
  );
  return computed(() => {
    const active = entries();
    return untracked(() => active.flatMap((e) => create(e) ?? []));
  });
}
export function composerActions(store: DshStore, editor: ComposerEditor) {
  const actions = createActions(store, "composer", (e) => e.composer?.(store, editor));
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
  const actions = createActions(store, "message", (e) => e.message?.(store, item, button));
  return {
    ...group(actions),
    menu: (action: MenuAction) => actions().map((a) => a.menu?.(action)),
  };
}
export function pendingActions(store: DshStore, prompt: () => QueuedMessage, button: () => ViewStyle) {
  return readyActions.entries(store).map((extension) => extension.pending?.(store, prompt, button));
}

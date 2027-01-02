import { SlotCore } from "@deepseek-ai/dsh-client-ui-slots/src/client/index.ts";
import { computed, signal, type JSX } from "nsh";
import type { SlotProps, SlotOptions, SlotComponent } from "@dsh-nsh/extensions";
import type { DshStore } from "../shared/app-store";
import { dshSlots } from "./dsh-slots";

type Dispose = () => void;
type Props = Record<string, unknown>;
export type { SlotOptions, SlotComponent };
// DSH declares component types against React. The pure registry stores opaque functions.
interface Entry {
  component: SlotComponent;
  options: SlotOptions;
  select?: SlotOptions["select"];
  inject?: SlotOptions["inject"];
}
interface NativeCore {
  register(options: SlotOptions, component: SlotComponent): Dispose;
  registerFactory(options: SlotOptions, component: SlotComponent): Dispose;
  entriesOfSlot(name: string): readonly Entry[];
  spec(name: string): { kind: string; scope: string } | undefined;
  subscribeDeclaration(name: string, fn: () => void): Dispose;
  onMutate(fn: (name: string) => void): Dispose;
  factory(name: string): (SlotOptions & { component: SlotComponent }) | undefined;
}
function createRegistry() {
  const slots = new SlotCore() as unknown as NativeCore;
  slots.register({ name: "root", children: dshSlots, priority: 1000 }, () => null);
  const revisions = new Map<string, ReturnType<typeof signal<number>>>();
  slots.onMutate((name) => revisions.get(name)?.update((n) => (n ?? 0) + 1));

  function inject(name: string, run: () => Dispose | void) {
    let dispose: Dispose | void;
    function update() {
      dispose?.();
      dispose = slots.spec(name) ? run() : undefined;
    }
    update();
    const stop = slots.subscribeDeclaration(name, update);
    return () => {
      stop();
      dispose?.();
    };
  }

  return { slots, revisions, inject };
}

const registries = new WeakMap<object, ReturnType<typeof createRegistry>>();
export function slotRegistry(store: DshStore) {
  const key = store.management ?? store;
  let registry = registries.get(key);
  if (!registry) registries.set(key, (registry = createRegistry()));
  return registry;
}

export function Slot(p: {
  name: string;
  store: DshStore;
  owner?: Props;
  entryKey?: string;
  include?: (options: SlotOptions) => boolean;
  children?: JSX.Element;
}) {
  const { slots, revisions } = slotRegistry(p.store);
  let revision = revisions.get(p.name);
  if (!revision) {
    revision = signal(0);
    revisions.set(p.name, revision);
  }
  const render = computed(() => {
    revision();
    const spec = slots.spec(p.name);
    const entries = slots
      .entriesOfSlot(p.name)
      .filter((entry) => !p.include || p.include(entry.options));
    if (spec?.kind === "list" || spec?.kind === "hoc") {
      entries.sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0));
    }
    if (!entries.length) return p.children;
    const props: SlotProps = {
      ...p.owner,
      store: p.store,
      sessionId:
        typeof p.owner?.sessionId === "string" || p.owner?.sessionId === null
          ? p.owner.sessionId
          : p.store.activeSessionId(),
      Slot,
    };
    const draw = (entry: Entry, children?: JSX.Element) =>
      entry.component({ ...props, ...entry.inject?.(props), children });
    if (spec?.kind === "hoc")
      return entries
        .filter((e) => e.options.key === undefined || e.options.key === p.entryKey)
        .reduceRight((child, e) => draw(e, child), p.children);
    if (spec?.kind === "chain") {
      for (const entry of entries) {
        const matched = entry.select?.(props);
        if (matched != null)
          return entry.component({ ...props, ...entry.inject?.(props), matched });
      }
      return p.children;
    }
    let selected = entries;
    if (spec?.kind === "keyed") selected = entries.filter((e) => e.options.key === p.entryKey);
    if (spec?.kind === "list")
      selected = entries.filter((e) => !e.select || e.select(props) != null);
    return selected.length
      ? selected.map((e) => draw(e, spec?.kind === "single" ? p.children : undefined))
      : p.children;
  });
  return <>{render()}</>;
}

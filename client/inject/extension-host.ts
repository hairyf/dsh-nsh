import { cleanup, computed, effect, signal, untracked } from "nsh";
import { Extensions } from "nsh/extensions";
import type { HostUI } from "@dsh-nsh/extensions";
import {
  Badge,
  Button,
  Card,
  Caption,
  Row,
  Section,
  Spinner,
  Status,
  Toggle,
  Meter,
  Sheet,
} from "../components/gallery-ui";
import type { DshStore } from "../shared/app-store";
import { isPluginInstalled } from "./activation";
import { dynamicApp, dynamicTui, dynamicCommands, dynamicActions } from "./dynamic";
import type { ActionExtension } from "./actions";
import { slots, inject, Slot, type SlotOptions, type SlotComponent } from "./slots";
import type { AppPluginAdapter } from "./app-types";
import type { TuiPluginAdapter } from "./tui-types";
import type { PluginCommand } from "./commands";

type Dispose = () => void;
interface ExtensionContext {
  readonly packageName: string;
  ui: HostUI;
  store: DshStore;
  effect(start: () => Dispose | void): Dispose;
  slots: {
    register(options: SlotOptions, component: SlotComponent): Dispose;
    registerFactory(options: SlotOptions, component: SlotComponent): Dispose;
    inject(name: string, start: () => Dispose | void): Dispose;
    factory: typeof slots.factory;
    Slot: typeof Slot;
  };
  app: { register(adapter: AppPluginAdapter): Dispose };
  tui: { register(adapter: TuiPluginAdapter): Dispose };
  commands: { register(command: PluginCommand): Dispose };
  actions: { register(actions: ActionExtension): Dispose };
  request<T>(action: string, args?: Record<string, unknown>): Promise<T>;
}
type Start = (ctx: ExtensionContext) => Dispose | void;

function mount(store: DshStore, id: string, packageName: string, start: Start) {
  const disposers = new Set<Dispose>();
  let live = true;
  function track(dispose: Dispose | void) {
    const stop = () => {
      if (disposers.delete(stop)) dispose?.();
    };
    disposers.add(stop);
    if (!live) stop();
    return stop;
  }
  function dispose() {
    live = false;
    for (const stop of [...disposers].reverse()) {
      try {
        stop();
      } catch (error) {
        store.showNotice(id, String(error), "error");
      }
    }
  }
  function register<T extends { meta: { packageName: string } }>(
    item: T,
    add: (entry: T) => Dispose,
  ) {
    if (item.meta.packageName !== packageName) throw Error("Extension package mismatch");
    return track(add(item));
  }
  try {
    track(
      start({
        packageName,
        ui: { Badge, Button, Card, Caption, Row, Section, Spinner, Status, Toggle, Meter, Sheet },
        store,
        effect: (start) => track(start()),
        slots: {
          register: (options, component) => track(slots.register(options, component)),
          registerFactory: (options, component) => track(slots.registerFactory(options, component)),
          inject: (name, start) => track(inject(name, start)),
          factory: (name) => slots.factory(name),
          Slot,
        },
        app: { register: (item) => register(item, dynamicApp.add) },
        tui: { register: (item) => register(item, dynamicTui.add) },
        commands: { register: (item) => register(item, dynamicCommands.add) },
        actions: { register: (item) => track(dynamicActions.add(item)) },
        async request<T>(action: string, args?: Record<string, unknown>) {
          if (!live) throw Error("Extension disposed");
          const result = await store.requestAsync<T>(action, args);
          if (!live) throw Error("Extension disposed");
          return result;
        },
      }),
    );
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}

export function startExtensionHost(store: DshStore) {
  const registrations = signal<{ id: string; start: Start }[]>([]);
  function onEnabled(id: string, start: Start) {
    if (!id || typeof start !== "function") throw Error("Invalid extension registration");
    if (registrations().some((entry) => entry.id === id)) throw Error("Duplicate extension ID");
    const entry = { id, start };
    registrations.update((items) => [...items, entry]);
    return () => registrations.update((items) => items.filter((item) => item !== entry));
  }
  function enabledPackage(id: string) {
    if (!store.engineReady() || store.management.pluginDiscovery() !== "ready") return;
    const grant = store.management.localExtensions.grants()[id];
    if (!grant || grant.revoked) return;
    const bundle = store.management.bundles().find((b) => b.name === grant.package);
    if (bundle?.dshNsh?.id !== id || bundle.dshNsh.root !== grant.root) return;
    if (isPluginInstalled(store, grant.package)) return grant.package;
  }
  const scope = computed(() => JSON.stringify([store.deviceScope(), store.runtime().dshPid]));
  effect(() => {
    scope();
    const active = new Map<string, { start: Start; packageName: string; stop: Dispose }>();
    effect(() => {
      const enabled = registrations().map((entry) => ({
        ...entry,
        packageName: enabledPackage(entry.id),
      }));
      untracked(() => {
        for (const [id, current] of active) {
          if (
            enabled.some(
              (e) =>
                e.id === id && e.start === current.start && e.packageName === current.packageName,
            )
          )
            continue;
          current.stop();
          active.delete(id);
        }
        for (const { id, start, packageName } of enabled) {
          if (!packageName || active.has(id)) continue;
          try {
            active.set(id, { start, packageName, stop: mount(store, id, packageName, start) });
          } catch (error) {
            store.showNotice(id, String(error), "error");
          }
        }
      });
    });
    return () => {
      for (const current of active.values()) current.stop();
      active.clear();
    };
  });
  const ready = Extensions.activate({ onEnabled });
  void ready.then((results) => {
    for (const result of results)
      if (!result.ok) store.showNotice(result.id, String(result.error), "error");
  });
  cleanup(
    store.management.localExtensions.bind({
      async install(bytes) {
        await ready;
        const result = await Extensions.install(bytes);
        if (!result.ok) throw result.error;
      },
      async uninstall(id) {
        await ready;
        await Extensions.uninstall(id);
      },
    }),
  );
}

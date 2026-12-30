import { cleanup, computed, effect, signal, untracked } from "nsh";
import { Extensions } from "nsh/extensions";
import type { HostUI } from "@dsh-nsh/ui";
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
export interface ExtensionContext {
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
export interface ExtensionDefinition {
  id: string;
  packageName: string;
  apply(ctx: ExtensionContext): Dispose | void;
}
export interface ExtensionHost {
  define(definition: ExtensionDefinition): Dispose;
}

function mountDefinition(store: DshStore, definition: ExtensionDefinition) {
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
        store.showNotice(definition.id, String(error), "error");
      }
    }
  }
  function register<T extends { meta: { packageName: string } }>(
    item: T,
    add: (entry: T) => Dispose,
  ) {
    if (item.meta.packageName !== definition.packageName) throw Error("Extension package mismatch");
    return track(add(item));
  }
  try {
    track(
      definition.apply({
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
  const definitions = signal<ExtensionDefinition[]>([]);
  const host: ExtensionHost = {
    define(definition) {
      if (!definition.id || !definition.packageName || typeof definition.apply !== "function")
        throw Error("Invalid extension definition");
      if (definitions().some((d) => d.id === definition.id)) throw Error("Duplicate extension ID");
      definitions.update((items) => [...items, definition]);
      return () => definitions.update((items) => items.filter((d) => d !== definition));
    },
  };
  const scope = computed(() => JSON.stringify([store.deviceScope(), store.runtime().dshPid]));
  effect(() => {
    scope();
    const active = new Map<ExtensionDefinition, Dispose>();
    effect(() => {
      const enabled = definitions().filter(
        (d) =>
          store.engineReady() &&
          store.management.pluginDiscovery() === "ready" &&
          store.management.bundles().some((b) => {
            if (b.name !== d.packageName || b.dshNsh?.id !== d.id) return false;
            const grant = store.management.localExtensions.grant(b.name);
            return grant?.[0] === d.id && grant[1].root === b.dshNsh.root;
          }) &&
          isPluginInstalled(store, d.packageName),
      );
      untracked(() => {
        for (const [definition, stop] of active)
          if (!enabled.includes(definition)) {
            stop();
            active.delete(definition);
          }
        for (const definition of enabled)
          if (!active.has(definition)) {
            try {
              active.set(definition, mountDefinition(store, definition));
            } catch (error) {
              store.showNotice(definition.id, String(error), "error");
            }
          }
      });
    });
    return () => {
      for (const stop of active.values()) stop();
      active.clear();
    };
  });
  const ready = Extensions.activate(host);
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

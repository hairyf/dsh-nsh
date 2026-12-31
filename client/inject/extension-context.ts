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
import type { Dependencies, Services, ExtensionSetting } from "@dsh-nsh/extensions";
import type { ExtensionScope } from "./cordis";
import {
  dynamicApp,
  dynamicTui,
  dynamicCommands,
  dynamicActions,
  dynamicSettings,
  terminalExtensions,
  terminalOverlays,
} from "./dynamic";
import { slots, inject, Slot, type SlotOptions, type SlotComponent } from "./slots";
import type { TerminalOverlay } from "./terminal-actions";

type Dispose = () => void;
export type ExtensionContext = ReturnType<typeof contextAPI> &
  Partial<Services> & {
    inject<K extends string = never>(
      deps: Dependencies<K> | readonly K[],
      start: (ctx: ExtensionContext & Pick<Services, K>) => Dispose | void,
    ): Dispose;
  };
export type Apply = (ctx: ExtensionContext) => Dispose | void;
type Owner = { packageName: string; order: number; builtin: boolean };
const ui = { Badge, Button, Card, Caption, Row, Section, Spinner, Status, Toggle, Meter, Sheet };

function validSetting(setting: ExtensionSetting) {
  if (
    typeof setting.id !== "string" ||
    !/^[a-zA-Z0-9_.-]+$/.test(setting.id) ||
    typeof setting.title !== "string" ||
    !setting.title.trim() ||
    typeof setting.get !== "function" ||
    typeof setting.set !== "function"
  )
    return false;
  if (setting.kind === "number") {
    const { min, max, step } = setting;
    return [min, max, step].every(Number.isFinite) && min <= max && step > 0;
  }
  if (setting.kind === "choice") {
    const { options } = setting;
    return (
      Array.isArray(options) &&
      options.length > 0 &&
      options.every(
        (pair) =>
          Array.isArray(pair) &&
          typeof pair[0] === "string" &&
          !!pair[0] &&
          typeof pair[1] === "string",
      ) &&
      new Set(options.map(([key]) => key)).size === options.length
    );
  }
  return setting.kind === "switch";
}

function contextAPI(store: DshStore, owner: Owner, scope: ExtensionScope) {
  function register<T>(source: { add(item: T, store: DshStore, order: number): Dispose }, item: T) {
    return scope.track(source.add(item, store, owner.order));
  }
  function registry<T extends { meta: { packageName: string } }>(source: {
    add(item: T, store: DshStore, order: number): Dispose;
  }) {
    return {
      register(item: T) {
        if (!owner.builtin && item.meta.packageName !== owner.packageName)
          throw Error("Extension package mismatch");
        return register(source, item);
      },
    };
  }
  return {
    packageName: owner.packageName,
    ui,
    store,
    services: scope.services,
    provide: scope.provide,
    effect: (start: () => Dispose | void) => scope.track(start()),
    slots: {
      register: (options: SlotOptions, component: SlotComponent) =>
        scope.track(slots.register(options, component)),
      registerFactory: (options: SlotOptions, component: SlotComponent) =>
        scope.track(slots.registerFactory(options, component)),
      inject: (name: string, start: () => Dispose | void) => scope.track(inject(name, start)),
      factory: (name: string) => slots.factory(name),
      Slot,
    },
    app: registry(dynamicApp),
    tui: registry(dynamicTui),
    commands: registry(dynamicCommands),
    settings: {
      register(setting: ExtensionSetting) {
        const id = owner.packageName + ":" + setting.id;
        if (id.length > 200 || !validSetting(setting)) throw Error("Invalid extension setting");
        if (dynamicSettings.entries(store).some((entry) => entry.id === id))
          throw Error("Duplicate extension setting: " + id);
        return register(dynamicSettings, { id, setting });
      },
    },
    actions: {
      register: (item: Parameters<typeof dynamicActions.add>[0]) => register(dynamicActions, item),
    },
    terminal: {
      register: (item: Parameters<typeof terminalExtensions.add>[0]) =>
        register(terminalExtensions, item),
      overlay: (name: TerminalOverlay["name"], render: TerminalOverlay["render"]) => {
        if (!owner.builtin && !name.startsWith("plugin:")) throw Error("Reserved terminal overlay");
        if (terminalOverlays.entries(store).some((item) => item.name === name))
          throw Error("Duplicate terminal overlay");
        return register(terminalOverlays, { name, render });
      },
    },
    async request<T>(action: string, args?: Record<string, unknown>) {
      if (!scope.live()) throw Error("Extension disposed");
      const result = await store.requestAsync<T>(action, args);
      if (!scope.live()) throw Error("Extension disposed");
      return result;
    },
  };
}

export function extensionContext(
  store: DshStore,
  owner: Owner,
  scope: ExtensionScope,
): ExtensionContext {
  const api = contextAPI(store, owner, scope);
  function inject<K extends string>(
    deps: Dependencies<K> | readonly K[],
    start: (ctx: ExtensionContext & Pick<Services, K>) => Dispose | void,
  ) {
    return scope.inject(deps, (child) =>
      start(extensionContext(store, owner, child) as ExtensionContext & Pick<Services, K>),
    );
  }
  return Object.assign(Object.create(scope.services) as Partial<Services>, api, { inject });
}

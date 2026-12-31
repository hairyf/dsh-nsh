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
import type {
  Dependencies,
  Services,
  ExtensionSetting,
  ExtensionContext,
  ExtensionPlugin,
  Dispose,
  Injected,
} from "@dsh-nsh/extensions";
import { Field, Choice, Note, Actions } from "../components/native/form";
import { extensionRuntime, type ExtensionScope } from "./cordis";
import { extensionEvents } from "./extension-events";
import { extensionRequest } from "./extension-request";
import { providerControl, registeredProviders } from "./providers";
import { presets } from "../shared/provider-directory";
import {
  dynamicApp,
  dynamicTui,
  dynamicCommands,
  dynamicActions,
  dynamicSettings,
  terminalExtensions,
  terminalOverlays,
} from "./dynamic";
import { slotRegistry, Slot, type SlotOptions, type SlotComponent } from "./slots";
import type { TerminalOverlay } from "./terminal-actions";

type Owner = {
  packageName: string;
  packages: readonly string[];
  order: number;
  authorized?: () => boolean;
};
const ui = {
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
  Field,
  Choice,
  Note,
  Actions,
};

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
  const { slots, inject } = slotRegistry(store);
  function requireActive() {
    if (!scope.live()) throw Error("Extension disposed");
  }
  function register<T>(source: { add(item: T, store: DshStore, order: number): Dispose }, item: T) {
    requireActive();
    return scope.track(source.add(item, store, owner.order));
  }
  function registry<T extends { meta: { packageName: string } }>(source: {
    add(item: T, store: DshStore, order: number): Dispose;
  }) {
    return {
      register(item: T) {
        if (!owner.packages.includes(item.meta.packageName))
          throw Error("Extension package mismatch");
        return register(source, item);
      },
    };
  }
  return {
    packageName: owner.packageName,
    isActive: scope.live,
    on: extensionEvents(store.management).subscriptions(store, scope, owner.packageName),
    ui,
    store,
    services: scope.services,
    provide: scope.provide,
    effect(start: () => Dispose | void) {
      requireActive();
      return scope.track(start());
    },
    slots: {
      register(options: SlotOptions, component: SlotComponent) {
        requireActive();
        const { provider, key } = options;
        const owned = (props: Parameters<SlotComponent>[0]) =>
          props.store.management === store.management && props.registration === owner.packageName
            ? component(props)
            : null;
        if (options.name === "settings.models.provider-detail")
          return scope.track(slots.register(options, owned));
        if (!provider) return scope.track(slots.register(options, component));
        if (
          options.name !== "settings.models.provider-card" ||
          !key ||
          !/^[a-z][a-z0-9_-]*$/.test(key) ||
          !provider.name.trim()
        )
          throw Error("Invalid provider registration");
        if (presets.has(key) || registeredProviders.entries(store).some((item) => item.id === key))
          throw Error("Duplicate provider: " + key);
        const source = providerControl(store, owner.packageName, key, provider, scope.live);
        const stop = slots.register(options, owned);
        const remove = registeredProviders.add(
          { id: key, source },
          store,
          options.order ?? owner.order,
        );
        return scope.track(() => {
          remove();
          stop();
        });
      },
      registerFactory(options: SlotOptions, component: SlotComponent) {
        requireActive();
        return scope.track(slots.registerFactory(options, component));
      },
      inject(name: string, start: () => Dispose | void) {
        requireActive();
        return scope.track(inject(name, start));
      },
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
        if (!name.startsWith("plugin:") || name.length === 7)
          throw Error("Reserved terminal overlay");
        if (terminalOverlays.entries(store).some((item) => item.name === name))
          throw Error("Duplicate terminal overlay");
        return register(terminalOverlays, { name, render });
      },
    },
    request<T>(action: string, args?: Record<string, unknown>) {
      return extensionRequest<T>(store, scope.live, action, args);
    },
  };
}

function extensionContext(store: DshStore, owner: Owner, scope: ExtensionScope): ExtensionContext {
  const api = contextAPI(store, owner, scope);
  // Cordis resolves the host registry. Expose its scoped facade so every
  // registration, including those in nested injections, belongs to this fiber.
  if ("slots" in scope.services) scope.services.slots = api.slots;
  function inject<K extends string>(
    deps: Dependencies<K> | readonly K[],
    start: (ctx: ExtensionContext & Pick<Services, K>) => Dispose | void,
  ) {
    return scope.inject(deps, (child) => {
      const context = extensionContext(store, owner, child);
      const names = "services" in deps ? (deps.services ?? []) : Array.isArray(deps) ? deps : [];
      if (!hasServices<K>(context, names)) throw Error("Missing injected service");
      return start(context);
    });
  }
  const context: ExtensionContext = { ...api, inject };
  Object.setPrototypeOf(context, scope.services);
  return context;
}

function hasServices<K extends string>(
  context: ExtensionContext,
  names: readonly K[],
): context is Injected<K> {
  return names.every(
    (name) => name in context.services && context[name] === context.services[name],
  );
}

export function extensionMount(store: DshStore) {
  const mount = extensionRuntime(store);
  return (id: string, owner: Owner, plugin: ExtensionPlugin<string>) =>
    mount(
      id,
      plugin.inject,
      (scope) => {
        const context = extensionContext(store, owner, scope);
        if (!hasServices(context, plugin.inject?.services ?? []))
          throw Error("Missing injected service");
        return plugin.apply(context);
      },
      owner.authorized,
    );
}

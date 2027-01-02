import { Context, type Fiber } from "@deepseek-ai/cordis";
import { cleanup, computed, effect, untracked } from "nsh";
import type { DshStore } from "../shared/app-store";
import { providerService } from "./providers";
import { modelDirectories } from "./model-directories";
import { slotRegistry } from "./slots";
import { isAdapterActive, isPluginInstalled } from "./activation";
import type { PluginDependencies, PluginRequirement } from "./builtin-types";

type Dispose = () => void;
type Apply = (scope: ExtensionScope) => Dispose | void;
type Mount = { id: string; deps: PluginDependencies; apply: Apply; authorized?: () => boolean };
export interface ExtensionScope {
  readonly services: Record<string, unknown>;
  live(): boolean;
  track(dispose: Dispose | void): Dispose;
  provide(name: string, value: unknown): Dispose;
  inject(deps: PluginDependencies | readonly string[], apply: Apply): Dispose;
}

function available(store: DshStore, plugin: PluginRequirement) {
  if (typeof plugin === "string") return isPluginInstalled(store, plugin);
  if ("packageName" in plugin) return isAdapterActive(store, plugin);
  return (
    isPluginInstalled(store, plugin.name) &&
    (!plugin.components ||
      plugin.components.every((id) => isPluginInstalled(store, plugin.name, id)))
  );
}

function serviceKey(name: string) {
  if (typeof name !== "string" || !/^[a-zA-Z][a-zA-Z0-9_.-]*$/.test(name))
    throw Error("Invalid service name");
  return "extension:" + name;
}

function deviceContext(store: DshStore, current: () => boolean) {
  const root = new Context();
  const directories = modelDirectories(store, current);
  root.provide(serviceKey("modelDirectories"), directories);
  root.provide(serviceKey("slots"), slotRegistry(store));
  root.provide(serviceKey("providers"), providerService(store, current));
  const active = root.fiber.state;
  const running = new WeakMap<Fiber, Dispose>();
  const checks = new Map<string, { refresh(): void; dispose(): void; users: number }>();
  root.on("internal/status", (fiber, previous) => {
    if (previous === active) running.get(fiber)?.();
  });

  function watchPlugins(plugins: readonly PluginRequirement[]) {
    const key =
      "dsh:condition:" + encodeURIComponent(JSON.stringify(plugins)).replaceAll(".", "%2E");
    let condition = checks.get(key);
    if (!condition) {
      let release: Dispose | undefined;
      function refresh() {
        const enabled = store.engineReady() && plugins.every((plugin) => available(store, plugin));
        if (enabled && !release) release = root.provide(key, true);
        if (!enabled && release) {
          const stop = release;
          release = undefined;
          stop();
        }
      }
      refresh();
      condition = { refresh, users: 0, dispose: () => release?.() };
      checks.set(key, condition);
    }
    const owned = condition;
    owned.users++;
    return {
      key,
      release() {
        if (--owned.users) return;
        checks.delete(key);
        owned.dispose();
      },
    };
  }

  function mount(
    parent: Context,
    id: string,
    deps: PluginDependencies,
    apply: Apply,
    inherited?: ExtensionScope,
    authorized?: () => boolean,
  ): Dispose {
    const { plugins = [], services = [] } = deps;
    if (!Array.isArray(plugins) || !Array.isArray(services))
      throw Error("Invalid extension dependencies");
    for (const plugin of plugins) {
      if (typeof plugin === "string" && plugin) continue;
      const name = plugin?.packageName ?? plugin?.name;
      const components = plugin?.requiredRows ?? plugin?.components ?? [];
      if (
        typeof name !== "string" ||
        !name ||
        !Array.isArray(components) ||
        components.some((row: unknown) => typeof row !== "string" || !row)
      )
        throw Error("Invalid plugin dependency");
    }
    const keys = services.map(serviceKey);
    const condition = plugins.length ? watchPlugins(plugins) : undefined;
    if (condition) keys.push(condition.key);
    const states = inherited ? undefined : store.management?.extensionStates;
    const report = (error: unknown) => {
      store.backend?.clientEvent?.("extension/error");
      store.showNotice(id, String(error), "error");
    };
    let stopped = false;
    let dispose: Dispose | undefined;
    function activate(ctx: Context) {
      if (
        stopped ||
        !current() ||
        (inherited && !inherited.live()) ||
        (authorized && !authorized())
      )
        return;
      const owned = new Set<Dispose>();
      let live = true;
      function close() {
        if (!live) return;
        live = false;
        if (current()) states?.set(id, "inactive");
        running.delete(ctx.fiber);
        for (const stop of [...owned].reverse()) {
          try {
            stop();
          } catch (error) {
            report(error);
          }
        }
      }
      function track(stop: Dispose | void) {
        const remove = () => {
          if (owned.delete(remove)) stop?.();
        };
        owned.add(remove);
        if (!live) remove();
        return remove;
      }
      const values: Record<string, unknown> = Object.create(inherited?.services ?? null);
      for (const name of services) values[name] = ctx.get(serviceKey(name));
      const scope: ExtensionScope = {
        services: values,
        live: () =>
          live &&
          current() &&
          (!inherited || inherited.live()) &&
          (!authorized || authorized()) &&
          (!plugins.length ||
            (store.engineReady() && plugins.every((plugin) => available(store, plugin)))),
        track,
        provide(name, value) {
          if (!scope.live()) throw Error("Extension disposed");
          if (["slots", "providers", "modelDirectories"].includes(name))
            throw Error("Reserved extension service");
          const release = ctx.provide(serviceKey(name), value);
          values[name] = value;
          return track(() => {
            delete values[name];
            release();
          });
        },
        inject(dependencies, start) {
          if (!scope.live()) throw Error("Extension disposed");
          const requirements = Array.isArray(dependencies)
            ? { services: dependencies }
            : (dependencies as PluginDependencies);
          return track(mount(ctx, id, requirements, start, scope));
        },
      };
      if ("modelDirectories" in values) values.modelDirectories = directories(scope);
      dispose = close;
      running.set(ctx.fiber, close);
      try {
        track(apply(scope));
        if (live && current()) states?.set(id, "active");
      } catch (error) {
        close();
        if (current()) states?.set(id, "failed");
        report(error);
      }
      return close;
    }
    const fiber = inherited
      ? parent.inject(keys, activate)
      : parent.plugin({ name: id, inject: keys, apply: activate });
    return () => {
      if (stopped) return;
      stopped = true;
      dispose?.();
      condition?.release();
      void fiber.dispose().catch(report);
    };
  }
  return {
    mount: ({ id, deps, apply, authorized }: Mount) =>
      mount(root, id, deps, apply, undefined, authorized),
    refresh() {
      for (const check of checks.values()) check.refresh();
    },
  };
}

const runtimes = new WeakMap<DshStore["management"], ReturnType<typeof createRuntime>>();
function createRuntime(store: DshStore) {
  const entries = new Set<Mount & { stop?: Dispose }>();
  const device = computed(() => JSON.stringify([store.deviceScope(), store.runtime().dshPid]));
  let context: ReturnType<typeof deviceContext> | undefined;
  effect(() => {
    const owner = device();
    const next = deviceContext(store, () => context === next && device() === owner);
    context = next;
    untracked(() => {
      for (const entry of entries) entry.stop = next.mount(entry);
    });
    effect(() => {
      store.engineReady();
      store.management.bundles();
      store.management.plugins();
      untracked(next.refresh);
    });
    return () => {
      context = undefined;
      for (const entry of entries) entry.stop?.();
    };
  });
  cleanup(() => runtimes.delete(store.management));
  return (id: string, deps: PluginDependencies = {}, apply: Apply, authorized?: () => boolean) => {
    const mount = { id, deps, apply, authorized };
    const entry = { ...mount, stop: context?.mount(mount) };
    entries.add(entry);
    return () => {
      if (entries.delete(entry)) entry.stop?.();
    };
  };
}

export function extensionRuntime(store: DshStore) {
  let runtime = runtimes.get(store.management);
  if (!runtime) runtimes.set(store.management, (runtime = createRuntime(store)));
  return runtime;
}

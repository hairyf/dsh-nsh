import { cleanup, effect, signal, untracked } from "nsh";
import { Extensions } from "nsh/extensions";
import type { DshStore } from "../shared/app-store";
import type { PluginDependencies } from "./builtin-types";
import { extensionRuntime } from "./cordis";
import { extensionContext, type Apply } from "./extension-context";

type Plugin = { inject?: PluginDependencies; apply: Apply };

export function extensionAPI(store: DshStore) {
  const mount = extensionRuntime(store);
  const registrations = signal(new Map<string, Plugin>());
  function onEnabled(id: string, start: Apply | Plugin) {
    const plugin = typeof start === "function" ? { apply: start } : start;
    if (!id || typeof plugin?.apply !== "function") throw Error("Invalid extension registration");
    if (registrations().has(id)) throw Error("Duplicate extension ID");
    registrations.update((items) => new Map(items).set(id, plugin));
    return () =>
      registrations.update((items) => {
        if (items.get(id) !== plugin) return items;
        const next = new Map(items);
        next.delete(id);
        return next;
      });
  }
  function authorizedPackage(id: string) {
    const m = store.management;
    if (!store.engineReady() || m.pluginDiscovery() !== "ready") return;
    const grant = m.localExtensions.grants()[id];
    if (!grant || grant.revoked) return;
    const bundle = m.bundles().find((b) => b.name === grant.package);
    if (bundle?.dshNsh?.id === id && bundle.dshNsh.root === grant.root) return grant.package;
  }
  const active = new Map<string, { plugin: Plugin; packageName: string; stop(): void }>();
  effect(() => {
    const enabled = new Map(
      Array.from(
        registrations(),
        ([id, plugin]) => [id, { plugin, packageName: authorizedPackage(id) }] as const,
      ),
    );
    untracked(() => {
      for (const [id, current] of active) {
        const next = enabled.get(id);
        if (next?.plugin === current.plugin && next.packageName === current.packageName) continue;
        current.stop();
        active.delete(id);
      }
      for (const [id, { plugin, packageName }] of enabled) {
        if (!packageName || active.has(id)) continue;
        try {
          const deps = {
            ...plugin.inject,
            plugins: [packageName, ...(plugin.inject?.plugins ?? [])],
          };
          const stop = mount(id, deps, (scope) =>
            plugin.apply(
              extensionContext(store, { packageName, order: Infinity, builtin: false }, scope),
            ),
          );
          active.set(id, { plugin, packageName, stop });
        } catch (error) {
          store.showNotice(id, String(error), "error");
        }
      }
    });
  });
  cleanup(() => {
    for (const item of active.values()) item.stop();
    active.clear();
  });
  return { onEnabled };
}

export function startExtensionHost(store: DshStore) {
  const ready = Extensions.activate(extensionAPI(store));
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

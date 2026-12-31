import { cleanup, effect, untracked } from "nsh";
import type { DshStore } from "../shared/app-store";
import type { BuiltinManifest, BuiltinPolicy, PluginDependencies } from "./builtin-types";
import { extensionRuntime } from "./cordis";
import { extensionContext, type Apply } from "./extension-context";

interface Builtin {
  metadata: BuiltinManifest;
  policy: BuiltinPolicy;
  inject: PluginDependencies;
  apply: Apply;
}

export function startBuiltins(store: DshStore, entries: readonly Builtin[]) {
  const mount = extensionRuntime(store);
  for (const { metadata, policy, inject, apply } of entries) {
    const plugins = inject.plugins?.map(
      (plugin) => metadata.packages.find((meta) => meta.packageName === plugin) ?? plugin,
    );
    if (policy === "managed" && !plugins?.length)
      throw Error("Missing DSH dependency for " + metadata.id);
    const start = () =>
      mount("builtin:" + metadata.id, { ...inject, plugins }, (scope) =>
        apply(
          extensionContext(
            store,
            {
              packageName: metadata.packages[0]?.packageName ?? metadata.id,
              order: metadata.order,
              builtin: true,
            },
            scope,
          ),
        ),
      );
    if (policy === "required" || policy === "managed") cleanup(start());
    else {
      const control = store.management.builtins.register(metadata, policy);
      effect(() => (control.enabled() ? untracked(start) : undefined));
    }
  }
}

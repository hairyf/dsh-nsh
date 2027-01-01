import { cleanup, effect, untracked } from "nsh";
import type { DshStore } from "../shared/app-store";
import type { BuiltinManifest, BuiltinPolicy, PluginDependencies } from "./builtin-types";
import type { ExtensionPlugin } from "@dsh-nsh/extensions";
import { extensionMount } from "./extension-context";

interface Builtin {
  metadata: BuiltinManifest;
  policy: BuiltinPolicy;
  inject: PluginDependencies;
  apply: ExtensionPlugin["apply"];
}

export function startBuiltins(store: DshStore, entries: readonly Builtin[]) {
  const mount = extensionMount(store);
  for (const { metadata, policy, inject, apply } of entries) {
    const plugins = inject.plugins?.map(
      (plugin) => metadata.packages.find((meta) => meta.packageName === plugin) ?? plugin,
    );
    if (policy === "managed" && !plugins?.length)
      throw Error("Missing DSH dependency for " + metadata.id);
    const names = metadata.packages.map((meta) => meta.packageName);
    if (!names.length) names.push(metadata.id);
    const start = () =>
      mount(
        "builtin:" + metadata.id,
        { packageName: names[0], packages: names, order: metadata.order },
        { inject: { ...inject, plugins }, apply },
      );
    if (policy === "required" || policy === "managed") cleanup(start());
    else {
      const control = store.management.builtins.register(metadata, policy);
      effect(() => (control.enabled() ? untracked(start) : undefined));
    }
  }
}

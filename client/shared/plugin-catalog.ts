import type { Bundle } from "./contracts/management";
import type { PluginMeta } from "../../plugins/adapt/types";

export function pluginCatalog(metadata: readonly PluginMeta[]) {
  const adapters = new Map(metadata.map((meta) => [meta.packageName, meta]));
  function display(bundle: Bundle): Bundle {
    const meta = adapters.get(bundle.name);
    if (!meta) return bundle;
    return {
      ...bundle,
      meta: { ...bundle.meta, title: meta.title, description: meta.description },
    };
  }
  function market(runtime: readonly Bundle[], available: readonly Bundle[]) {
    const merged = new Map<string, Bundle>();
    for (const row of [...runtime, ...available])
      if (!merged.has(row.name)) merged.set(row.name, display(row));
    for (const [name, meta] of adapters) {
      if (merged.has(name)) continue;
      merged.set(
        name,
        display({
          name,
          enabled: false,
          installed: false,
          optional: true,
          removable: true,
          official: false,
          availability: "available",
          installTarget: { spec: meta.installSpec ?? name, version: "" },
          rows: [],
        }),
      );
    }
    return [...merged.values()];
  }
  function matches(bundle: Bundle, query: string, title: string, summary: string) {
    const meta = adapters.get(bundle.name);
    const fields = meta
      ? [bundle.name, meta.title.zh, meta.title.en, meta.description.zh, meta.description.en]
      : [bundle.name, title, summary];
    return fields.join(" ").toLowerCase().includes(query.trim().toLowerCase());
  }
  return { display, market, matches, adapted: (name: string) => adapters.has(name) };
}

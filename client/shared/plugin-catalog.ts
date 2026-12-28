import type { Bundle, PluginRow } from "./contracts/management";
import type { PluginMeta } from "../../plugins/adapt/types";

export function pluginCatalog(metadata: readonly PluginMeta[]) {
  const adapters = new Map(metadata.map((meta) => [meta.packageName, meta]));
  const embedded = (name: string) => !!adapters.get(name)?.embeddedIn;
  // Some adapters target a single module within a larger Host bundle. Surface its
  // live entry independently without presenting its parent as an install target.
  function inventory(bundles: readonly Bundle[], entries: readonly PluginRow[]) {
    const rows = [...bundles];
    for (const { embeddedIn, packageName, hostRowId } of metadata) {
      if (!embeddedIn || !hostRowId || bundles.some((b) => b.name === packageName)) continue;
      const parent = bundles.find((bundle) => bundle.name === embeddedIn);
      const row = parent?.rows.find(
        (item) => item.rowId === hostRowId && item.moduleName === packageName,
      );
      // A standalone Host may expose the module without its containing bundle.
      const entry = entries.find(
        (item) => item.moduleName === packageName && (!parent || item.entryId === row?.entryId),
      );
      if (!entry) continue;
      rows.push({
        name: packageName,
        meta: entry.meta,
        enabled: entry.enabled && (!parent || parent.enabled),
        installed: true,
        optional: false,
        removable: false,
        official: parent?.official ?? false,
        readOnlyReason: entry.readOnlyReason ?? parent?.readOnlyReason,
        availability: parent?.availability ?? "installation",
        error: parent?.error,
        rows: [{ rowId: hostRowId, moduleName: packageName, entryId: entry.entryId }],
      });
    }
    return rows;
  }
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
      if (merged.has(name) || meta.embeddedIn) continue;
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
  return {
    display,
    inventory,
    market,
    matches,
    embedded,
    adapted: (name: string) => adapters.has(name),
  };
}

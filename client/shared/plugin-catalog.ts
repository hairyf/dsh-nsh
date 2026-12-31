import type { Bundle, PluginRow } from "./contracts/management";
import type { PluginMeta } from "../inject/types";

export interface PluginSettings {
  writable: boolean;
  namespaces: { ns: string; revision: number; value: Record<string, unknown> }[];
}

export function isBundlePresent(bundle: Bundle) {
  return bundle.installed || bundle.enabled || bundle.availability === "installation" || bundle.availability === "profile";
}

export function local(text: string | Record<string, string> | undefined, lang: string) {
  return typeof text === "string" ? text : text?.[lang] ?? text?.[lang.split("-")[0]] ?? text?.en ?? text?.zh;
}

// Keep the Host's component order and match live switches by entry identity, even after reloads.
export function pluginComponents(bundle: Bundle, entries: readonly PluginRow[], lang: string) {
  const byId = new Map(entries.map(entry => [entry.entryId, entry]));
  return (bundle.rows ?? []).map(row => {
    // listBundles and listPlugins can straddle a loader refresh. Match only a
    // unique patch target, never another component that uses the same module.
    let entry = row.entryId ? byId.get(row.entryId) : undefined;
    if (!entry) {
      const matches = entries.filter(
        (item) => item.patchId === row.rowId && item.moduleName === row.moduleName,
      );
      if (matches.length === 1) entry = matches[0];
    }
    const title = local(row.meta?.title, lang) || local(entry?.meta?.title, lang);
    const description = local(row.meta?.description, lang) || local(entry?.meta?.description, lang);
    const name = title || row.rowId || row.moduleName;
    return {
      ...row,
      ...entry,
      entryId: entry?.entryId ?? row.entryId,
      enabled: !!entry?.enabled,
      description,
      title: lang.startsWith("en")
        ? name.replace(/(^|[\s(/-])([a-z])/g, (part) => part.toUpperCase())
        : name,
    };
  });
}

export type PluginComponent = ReturnType<typeof pluginComponents>[number];

export function pluginCatalog(metadata: readonly PluginMeta[]) {
  const adapters = new Map(metadata.map((meta) => [meta.packageName, meta]));
  const embedded = (name: string) => !!adapters.get(name)?.embeddedIn;
  // Some adapters target a single module within a larger Host bundle. Surface its
  // live entry independently without presenting its parent as an install target.
  function inventory(bundles: readonly Bundle[], entries: readonly PluginRow[], settings?: PluginSettings) {
    const rows = [...bundles];
    for (const { embeddedIn, packageName, hostRowId, componentRows, enabledSetting } of metadata) {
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
      const view = settings?.namespaces?.find(item => item.ns === enabledSetting?.ns);
      const selected = enabledSetting && view?.value?.[enabledSetting.key];
      const components = parent?.rows.filter(item => componentRows?.includes(item.rowId)) ?? [];
      const effective = typeof selected === "boolean" ? selected : !components.length || components.some(item => !!item.entryId);
      rows.push({
        name: packageName,
        meta: entry.meta,
        enabled: entry.enabled && (!parent || parent.enabled) && effective,
        installed: true,
        optional: false,
        removable: false,
        official: parent?.official ?? false,
        // The parent can be protected from removal while the entry is writable.
        readOnlyReason: entry.readOnlyReason ?? (view && !settings?.writable ? "read-only" : undefined),
        availability: parent?.availability ?? "installation",
        error: parent?.error,
        rows: [row ?? { rowId: hostRowId, moduleName: packageName, entryId: entry.entryId }, ...components],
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
      if (merged.has(name) || meta.embeddedIn || meta.hostProvided) continue;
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
    meta: (name: string) => adapters.get(name),
    needsSettings: (entries: readonly PluginRow[]) => entries.some(row => row.enabled && adapters.get(row.moduleName)?.enabledSetting),
    display,
    inventory,
    market,
    matches,
    embedded,
    adapted: (name: string) => adapters.has(name),
  };
}

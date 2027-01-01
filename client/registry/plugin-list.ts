import {
  DESKTOP_ONLY_BUNDLES,
  EXTENSION_BUNDLES,
  HIDDEN_BUNDLES,
  MORE_BUNDLES,
  OPTIONAL_BUNDLES,
  ON_DEMAND_BUNDLES,
} from "@deepseek-ai/dsh-official-bundles";
import type { Bundle, PluginRow } from "../shared/contracts/management";
import { adapterOrder, catalog, officialAdapters } from "./catalog";

// Follow DSH's listedInPlugins without removing dependencies from the Host inventory.
export function listedPlugins(bundles: Bundle[], entries: PluginRow[]) {
  const running = new Set(entries.filter((entry) => entry.enabled).map((entry) => entry.entryId));
  return bundles.filter((bundle) => {
    const { name, enabled, installed, official, error, installTarget } = bundle;
    if (HIDDEN_BUNDLES.has(name) || DESKTOP_ONLY_BUNDLES.has(name)) return false;
    if (bundle.listedByDefault === false && !enabled && !installed) {
      return bundle.rows?.some((row) => row.entryId && running.has(row.entryId));
    }
    // NSH also offers native packages before installation and explicit third-party targets.
    return (
      official ||
      installed ||
      error ||
      installTarget ||
      catalog.adapted(name) ||
      (!name.startsWith("@deepseek-ai/") && (enabled || bundle.availability === "installation"))
    );
  });
}

const optional = new Set<string>([...OPTIONAL_BUNDLES, ...ON_DEMAND_BUNDLES]);
export const groupOrder = ["recommended", "official", "experimental", "extra"] as const;
export type PluginGroup = (typeof groupOrder)[number];

export function pluginGroup(bundle: Bundle): PluginGroup {
  if (optional.has(bundle.name)) return "experimental";
  if (officialAdapters.has(bundle.name)) return "official";
  if (catalog.adapted(bundle.name)) return "recommended";
  return bundle.official ? "official" : "extra";
}

// PluginManagerPage.orderOptionalBundles preserves Host order between the two ranked lists.
export function pluginRank(bundle: Bundle) {
  if (pluginGroup(bundle) !== "experimental") return adapterOrder.indexOf(bundle.name);
  const first = EXTENSION_BUNDLES.indexOf(bundle.name);
  if (first >= 0) return first;
  return EXTENSION_BUNDLES.length + 1 + MORE_BUNDLES.indexOf(bundle.name);
}

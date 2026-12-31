import type { createManagement } from "../shared/management";
import type { PluginMeta } from "./types";

export type PluginInventory = {
  management: Pick<ReturnType<typeof createManagement>, "bundles" | "plugins">;
};

const INACTIVE_PHASES = new Set(["failed", "disposed", "inactive"]);

export function isPluginInstalled(
  store: PluginInventory,
  packageName: string,
  hostRowId?: string,
  embeddedIn?: string,
): boolean {
  const bundles = store.management.bundles();
  const parent = embeddedIn ? bundles.find((b) => b.name === embeddedIn) : undefined;
  const bundle = bundles.find((b) => b.name === packageName) ?? parent;
  if (bundle && (!bundle.enabled || bundle.incompatible || bundle.error || bundle.availability === "missing"))
    return false;
  // Older profiles may leave an entry in the last list after removing its dependency.
  if (
    bundle &&
    !bundle.installed &&
    !bundle.availability &&
    !bundle.official &&
    !bundle.rows?.length
  )
    return false;
  const entries = store.management.plugins();
  if (hostRowId) {
    // installed denotes a profile dependency, not whether the installation supplies a live host.
    const host = bundle?.rows?.find(
      (row) => row.rowId === hostRowId && (!embeddedIn || row.moduleName === packageName),
    );
    if (bundle && !host?.entryId) return false;
    return entries.some(
      (row) =>
        (host ? row.entryId === host.entryId : row.moduleName === packageName) &&
        (!embeddedIn || row.moduleName === packageName) &&
        row.enabled &&
        row.fiberPhase === "active",
    );
  }
  const rows = entries.filter(
    (p) =>
      p.moduleName === packageName &&
      (!bundle?.rows?.length || bundle.rows.some((r) => r.entryId === p.entryId)),
  );
  if (!rows.length && bundle?.rows?.length) {
    return bundle.rows.some((r) =>
      entries.some((p) => p.entryId === r.entryId && p.enabled && p.fiberPhase === "active"),
    );
  }
  return rows.length
    ? rows.some((p) => p.enabled && !INACTIVE_PHASES.has(p.fiberPhase ?? ""))
    : !!bundle;
}

export function isAdapterActive(
  store: PluginInventory,
  meta: Pick<PluginMeta, "packageName" | "hostRowId" | "embeddedIn" | "requiredRows">,
) {
  if (!isPluginInstalled(store, meta.packageName, meta.hostRowId, meta.embeddedIn)) return false;
  if (!meta.requiredRows) return true;
  const bundle = store.management.bundles().find((b) => b.name === meta.packageName);
  return (
    !bundle?.rows?.length ||
    meta.requiredRows.every((id) => isPluginInstalled(store, meta.packageName, id))
  );
}

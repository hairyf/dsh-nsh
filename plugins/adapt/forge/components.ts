import type { DshStore } from "../../../client/shared/app-store";
import { isPluginInstalled } from "../../../client/inject/activation";
import { forgeMeta } from "./meta";

export function isForgeRowActive(store: DshStore, rowId: string) {
  return store.management.bundles().some(b => b.name === forgeMeta.packageName && b.enabled) &&
    isPluginInstalled(store, forgeMeta.packageName, rowId);
}

export function reviewPanelActive(store: DshStore) {
  return ["forge", "forge-session", "forge-panel"].every(row => isForgeRowActive(store, row));
}

import type { DshStore } from "../../../../client/shared/app-store";
import { isPluginInstalled } from "../../../../client/inject/activation";
import { forgeMeta } from "../meta";

export const reviewRows = ["forge", "forge-session", "forge-panel"];
export const worktreeRows = ["worktree", "worktree-ui"];

export function isForgeRowActive(store: DshStore, rowId: string) {
  return (
    store.management.bundles().some((b) => b.name === forgeMeta.packageName && b.enabled) &&
    isPluginInstalled(store, forgeMeta.packageName, rowId)
  );
}

export function reviewPanelActive(store: DshStore) {
  return reviewRows.every((row) => isForgeRowActive(store, row));
}

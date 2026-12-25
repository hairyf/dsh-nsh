import type { ConfigPreview } from "../../shared/contracts/config-import";

export function selectDefaults(plan: ConfigPreview) {
  return plan.changes.filter(change => change.kind === "setting").map(change => change.id);
}

export function toggleSelection(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id];
}

export function applyParams(code: string, plan: ConfigPreview | null, ids: string[]) {
  if (!plan || !ids.length || !code.trim()) return null;
  const selected = plan.changes.filter(change => ids.includes(change.id)).map(change => change.id);
  return selected.length === ids.length ? { code, revision: plan.revision, selected } : null;
}

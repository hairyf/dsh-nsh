// Adapted from DS Bot a6b1ddc shared/settings-intent.js and client/settings-intent-model.js.
import type { botApi } from "../../shared/api";
import { accepts, type Catalog, type Control, type Value } from "../../shared/intent/catalog";
import { detectSecrets } from "../settings/secret-mask";

type Reply = { items: { id: string; value?: unknown }[]; note?: string };
export type Row = { control: Control; value?: Value };
export type Change = Row & { value: Value };
export const changed = (row: Row): row is Change =>
  row.value !== undefined && row.value !== row.control.spec.value;

export function validChange({ control, value }: Change, models: Catalog["models"]) {
  return accepts(control.spec, value, models) && !(typeof value === "string" && hasSecret(value));
}

export function hasSecret(text: string) {
  return (
    detectSecrets(text).length > 0 ||
    /(?:\b(?:password|api[ _-]?key|token|secret|authorization)\b|密钥|密码|令牌)["']?\s*(?:[:=：]|是|为)\s*\S|\bbearer\s+\S+|\bsk-[a-z0-9_-]{16,}/i.test(
      text,
    )
  );
}

export function preview(catalog: Catalog, text: string) {
  const terms = text
    .toLowerCase()
    .trim()
    .split(/[\s,;，、；。]+/)
    .filter(Boolean);
  const rows: Row[] = [];
  for (const control of catalog.controls.values()) {
    const { name, options, id } = control.spec;
    const names = [name, id, ...(options ?? []).map(([, label]) => label)].map((s) =>
      s.toLowerCase(),
    );
    if (terms.some((q) => names.some((n) => n.includes(q) || (n.length > 1 && q.includes(n)))))
      rows.push({ control });
    if (rows.length === 5) break;
  }
  return rows;
}

export async function propose(api: ReturnType<typeof botApi>, catalog: Catalog, text: string) {
  if (!text.trim() || text.length > 2000 || hasSecret(text)) throw Error("Invalid request");
  const models = catalog.models.filter((m) => !hasSecret(JSON.stringify(m)));
  const settings = Array.from(catalog.controls.values(), (c) => c.spec)
    .filter((s) => !hasSecret(JSON.stringify(s)))
    .slice(0, 600);
  const answer = await api.call<Reply>("settings-intent", { text: text.trim(), settings, models });
  if (!Array.isArray(answer?.items)) throw Error("Invalid reply");
  const rows = new Map<string, Row>();
  const offered = new Set(settings.map((s) => s.id));
  for (const item of answer.items) {
    if (!offered.has(item?.id) || rows.has(item.id)) continue;
    const control = catalog.controls.get(item.id)!;
    rows.set(
      item.id,
      accepts(control.spec, item.value, models) &&
        !(typeof item.value === "string" && hasSecret(item.value))
        ? { control, value: item.value }
        : { control },
    );
  }
  const note =
    typeof answer.note === "string" && !hasSecret(answer.note) ? answer.note.slice(0, 240) : "";
  return { rows: [...rows.values()], note };
}

// Reread before writing. A retry after a lost acknowledgement skips settings already applied.
export async function commit(
  changes: Change[],
  fresh: () => Promise<Catalog>,
  active: () => boolean,
) {
  const catalog = await fresh();
  const groups = new Map<NonNullable<Control["save"]>, Change[]>();
  const undo: Change[] = [];
  const failed: Change[] = [];
  let conflict = catalog.readOnly;
  let changedMain = false;
  for (const change of changes) {
    const { spec, setting } = change.control;
    // Only the last main Bot can be demoted and restored in place.
    if (spec.id.startsWith("bot:") && spec.id.endsWith(":main")) {
      const hidden = spec.id.slice(0, -4) + "hidden";
      if (
        changedMain ||
        changes.some((other) => other.control.spec.id === hidden && other.value === true)
      )
        conflict = true;
      changedMain = true;
    }
    const current = catalog.controls.get(spec.id);
    if (
      !current?.save ||
      current.setting !== setting ||
      current.spec.kind !== spec.kind ||
      !validChange({ control: current, value: change.value }, catalog.models) ||
      (current.spec.value !== change.value && current.spec.value !== spec.value)
    ) {
      conflict = true;
      break;
    }
    if (current.spec.value === change.value) continue;
    const group = groups.get(current.save) ?? [];
    group.push(change);
    groups.set(current.save, group);
  }
  if (conflict || !active()) return { conflict: true, undo, failed };
  for (const [save, items] of groups) {
    if (!active()) break;
    try {
      await save(Object.fromEntries(items.map(({ control, value }) => [control.spec.id, value])));
      for (const { control, value } of items) {
        const previous = control.spec.value;
        if (previous !== undefined)
          undo.push({ control: { ...control, spec: { ...control.spec, value } }, value: previous });
      }
    } catch {
      failed.push(...items);
    }
  }
  return { conflict: false, undo, failed };
}

import type { DshStore } from "../../../shared/app-store";

export type GroupMode = "model" | "provider";
type Model = ReturnType<DshStore["models"]>[number];
type Group = { id: string; label: string; models: Model[] };

// Presentation only: never derive a provider/model route from the display label.
export function modelGroups(models: Model[], mode: GroupMode) {
  const groups = new Map<string, Group>();
  for (const model of models) {
    const label = mode === "provider" ? model.provider :
      (model.label || model.id).split(/\s+(?:@|·)\s+/, 1)[0].trim() || model.id;
    // DeepSeek-V4.1-Flash and DeepSeek V4.1 Flash are the same display family.
    // Keep version dots, plus signs and variant suffixes such as Pro and Flash.
    const key = mode === "provider" ? model.provider : label.toLowerCase().replace(/[\s_-]+/g, " ");
    const id = `${mode}:${key}`;
    let group = groups.get(id);
    if (!group) {
      group = { id, label, models: [] };
      groups.set(id, group);
    }
    group.models.push(model);
  }
  return groups;
}

export type GroupMode = "model" | "provider";
type Model = { id: string; provider: string; providerName?: string; label: string };
type Group<T extends Model> = { id: string; label: string; models: T[] };

const brandNames = new Map(
  ["DeepSeek", "OpenAI", "ChatGPT", "GitHub", "xAI", "OpenRouter", "API", "AI"].map((name) => [
    name.toLowerCase(),
    name,
  ]),
);

export function providerTitle(id: string) {
  return id.split(/[-_\s]+/).filter(Boolean).map(word =>
    brandNames.get(word.toLowerCase()) ?? word.charAt(0).toUpperCase() + word.slice(1)
  ).join(" ") || id;
}

// Presentation only: never derive a provider/model route from the display label.
export function modelGroups<T extends Model>(models: T[], mode: GroupMode) {
  const groups = new Map<string, Group<T>>();
  for (const model of models) {
    const label = mode === "provider" ? model.providerName || providerTitle(model.provider) :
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

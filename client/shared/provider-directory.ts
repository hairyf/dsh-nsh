import { providerPresets } from "./provider-presets";
import { mergeModels, type Provider } from "./providers";
import type { OAuthRoute } from "./provider-auth";

export const presets = new Map(providerPresets.map((preset) => [preset.id, preset]));

export function directory(saved: Provider[], route: (id: string) => OAuthRoute | undefined) {
  const byId = new Map(saved.map((item) => [item.id, item]));
  const items = providerPresets.map((preset): Provider => {
    const existing = byId.get(preset.id);
    const defaults = {
      id: preset.id,
      displayName: preset.name,
      protocol: preset.api,
      baseURL: preset.baseURL,
      enabled: !preset.unavailable && !!preset.enabled,
      models: preset.models,
    };
    const oauth = route(preset.id);
    if (!existing && !oauth?.available) return defaults;
    const catalog = new Map(preset.models.map((model) => [model.id, model]));
    const item = { ...defaults, ...existing };
    if (oauth?.available) {
      item.enabled = oauth.enabled;
      item.models = oauth.models;
    }
    const models = item.models.map((model) => {
      const base = catalog.get(model.id);
      return {
        ...model,
        abilities: model.abilities ?? base?.abilities,
        type: model.type ?? base?.type,
        reasoningEfforts:
          model.reasoningEfforts ??
          (item.protocol === preset.api ? base?.reasoningEfforts : undefined),
      };
    });
    return { ...item, models: oauth?.available ? models : mergeModels(models, preset.models) };
  });
  return items.concat(saved.filter((item) => !presets.has(item.id)));
}

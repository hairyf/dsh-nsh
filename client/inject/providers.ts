import type { ProviderCapability, ProviderInfo, ProviderService } from "@dsh-nsh/extensions";
import type { DshStore } from "../shared/app-store";
import { isOAuth, type OAuthList } from "../shared/provider-auth";
import { directory, presets } from "../shared/provider-directory";
import { chatModel, type ProviderModel, type ProviderSnapshot } from "../shared/providers";

function capability(model: ProviderModel): ProviderCapability {
  return model.type ?? (chatModel(model) ? "chat" : "asr");
}

export function providerService(store: DshStore, current: () => boolean): ProviderService {
  function check() {
    if (!current() || !store.engineReady()) throw Error("Provider settings unavailable");
  }
  async function snapshot() {
    check();
    const [saved, oauth] = await Promise.all([
      store.requestAsync<ProviderSnapshot>("providers/list"),
      store.requestAsync<OAuthList>("providers/oauthList").catch(() => undefined),
    ]);
    check();
    const route = (id: string) => oauth?.providers.find((entry) => entry.id === id);
    return { items: directory(saved.providers, route), route };
  }
  const destination = (id: string) => ("provider:" + id) as ProviderInfo["destination"];
  return {
    destination,
    async list(filter = {}) {
      const { items, route } = await snapshot();
      return items.flatMap((item): ProviderInfo[] => {
        if (filter.enabled !== undefined && item.enabled !== filter.enabled) return [];
        const capabilities = new Set(item.models.map(capability));
        const overrides = presets.get(item.id)?.capabilities ?? {};
        for (const key of Object.keys(overrides) as ProviderCapability[]) {
          if (overrides[key]) capabilities.add(key);
          else capabilities.delete(key);
        }
        if (filter.capability && !capabilities.has(filter.capability)) return [];
        return [
          {
            id: item.id,
            name: item.displayName || item.id,
            enabled: item.enabled,
            configured: isOAuth(item.id)
              ? route(item.id)?.authorized
              : (item.hasApiKey ?? (item.apiKeyEnv ? undefined : false)),
            capabilities: [...capabilities],
            destination: destination(item.id),
          },
        ];
      });
    },
    async models(filter = {}) {
      const { items } = await snapshot();
      return items.flatMap((item) => {
        if (filter.provider && item.id !== filter.provider) return [];
        return item.models.flatMap((model) => {
          const kind = capability(model);
          const enabled = item.enabled && model.enabled !== false;
          if (filter.capability && kind !== filter.capability) return [];
          if (filter.enabled !== undefined && enabled !== filter.enabled) return [];
          return [
            {
              id: model.id,
              name: model.name || model.id,
              provider: item.id,
              capability: kind,
              enabled,
            },
          ];
        });
      });
    },
  };
}

import type {
  ProviderCapability,
  ProviderInfo,
  ProviderService,
  ProviderRegistration,
} from "@dsh-nsh/extensions";
import type { DshStore } from "../shared/app-store";
import type { createManagement } from "../shared/management";
import { isOAuth, type OAuthList, type OAuthRoute } from "../shared/provider-auth";
import { directory, presets } from "../shared/provider-directory";
import {
  chatModel,
  type Provider,
  type ProviderModel,
  type ProviderSnapshot,
} from "../shared/providers";
import { registry } from "./dynamic";
import { signal, Storage } from "nsh";

type Source = Omit<ProviderRegistration, "enabled"> & {
  packageName: string;
  pending(): boolean;
  enabled(): boolean;
  userDefined(): boolean;
  sync(snapshot: ProviderSnapshot): void;
};
export type DirectoryProvider = Provider & { extension?: Source };
export const registeredProviders = registry<{ id: string; source: Source }>();

export function syncProviderOwners(store: DshStore, snapshot: ProviderSnapshot) {
  for (const { source } of registeredProviders.entries(store)) source.sync(snapshot);
}

export function disabledProviders(store: {
  management: ReturnType<typeof createManagement>;
}): Set<string> {
  const disabled = new Set<string>();
  for (const { id, source } of registeredProviders.entries(store)) {
    if (!source.userDefined() && !source.enabled()) disabled.add(id);
  }
  return disabled;
}

// A provider can own its setting through the Host. Otherwise keep the user's
// choice separate from the plugin's initial default, per profile and device.
export function providerControl(
  store: DshStore,
  packageName: string,
  id: string,
  definition: ProviderRegistration,
  live: () => boolean,
): Source {
  const key = "extensions.provider." + JSON.stringify([store.deviceScope(), packageName, id]);
  const local = signal<boolean | undefined>(undefined);
  const pending = signal(!definition.enabled);
  const userDefined = signal(false);
  let receivedSnapshot = false;
  const source: Source = {
    ...definition,
    get name() {
      return definition.name;
    },
    get description() {
      return definition.description;
    },
    packageName,
    pending,
    userDefined,
    sync(snapshot) {
      receivedSnapshot = true;
      userDefined.set(snapshot.providers.some((item) => item.id === id));
    },
    enabled: () => definition.enabled?.() ?? local() ?? definition.defaultEnabled ?? false,
  };
  const current = () =>
    live() && registeredProviders.entries(store).some((entry) => entry.source === source);
  // A user-defined provider with the same ID owns the catalog even before
  // the settings page is opened. Never overwrite a newer settings response.
  if (store.requestAsync)
    void store
      .requestAsync<ProviderSnapshot>("providers/list")
      .then((snapshot) => {
        if (current() && !receivedSnapshot) source.sync(snapshot);
      })
      .catch(() => {});
  if (!definition.enabled) {
    void Storage.getItem(key)
      .then((value) => {
        if (current() && value !== null) local.set(value === "enabled");
      })
      .catch((error) => {
        if (current()) store.showNotice(definition.name, String(error), "error");
      })
      .finally(() => pending.set(false));
  }
  async function run(action: () => void | Promise<void>) {
    if (!current() || pending() || userDefined() || !store.engineReady()) return;
    pending.set(true);
    try {
      await action();
      if (current()) store.readCatalog(true);
    } catch (error) {
      if (current()) store.showNotice(definition.name, String(error), "error");
    } finally {
      pending.set(false);
    }
  }
  if (!definition.enabled || definition.setEnabled) {
    source.setEnabled = (enabled) =>
      run(async () => {
        await definition.setEnabled?.(enabled);
        if (current() && !definition.enabled) {
          await Storage.setItem(key, enabled ? "enabled" : "disabled");
          if (current()) local.set(enabled);
        }
      });
  }
  if (definition.saveModels)
    source.saveModels = (models) => run(() => definition.saveModels!(models));
  if (definition.refreshModels) source.refreshModels = () => run(() => definition.refreshModels!());
  return source;
}

export function providerDirectory(
  store: DshStore,
  saved: Provider[],
  route: (id: string) => OAuthRoute | undefined,
) {
  const items: DirectoryProvider[] = directory(saved, route);
  const ids = new Set(items.map((item) => item.id));
  for (const { id, source } of registeredProviders.entries(store)) {
    if (ids.has(id)) continue;
    ids.add(id);
    items.push({
      id,
      displayName: source.name,
      description: source.description,
      logo: source.logo,
      enabled: source.enabled(),
      protocol: "",
      baseURL: "",
      models: (source.models?.() ?? []).map(({ capability, input, ...model }) => ({
        ...model,
        input: input?.slice(),
        type: capability,
      })),
      extension: source,
    });
  }
  return items;
}

// Pass only the public DSH directory fields to presentation slots. In particular,
// provider settings can carry private headers and plugin-owned write callbacks.
export function providerOwner(item: DirectoryProvider, saved: boolean) {
  const source = item.extension;
  return {
    provider: {
      id: item.id,
      provider: item.id,
      displayName: item.displayName || item.id,
      description: item.description,
      settingsNs: source?.settingsNs ?? item.id,
      settingsPath: source?.settingsPath ?? [],
      active: item.enabled,
      enabled: item.enabled,
    },
    registration: source?.packageName,
    configured: source ? source.configured?.() : saved,
    keyConfigured: item.hasApiKey,
  };
}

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
    return { items: providerDirectory(store, saved.providers, route), route };
  }
  const destination = (id: string) => ("provider:" + id) as ProviderInfo["destination"];
  return {
    destination,
    async refresh() {
      check();
      await store.readCatalog(true);
      check();
    },
    async list(filter = {}) {
      const { items, route } = await snapshot();
      return items.flatMap((item): ProviderInfo[] => {
        if (filter.enabled !== undefined && item.enabled !== filter.enabled) return [];
        const capabilities = new Set(item.models.map(capability));
        for (const key of item.extension?.capabilities ?? []) capabilities.add(key);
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
            configured: item.extension
              ? item.extension.configured?.()
              : isOAuth(item.id)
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

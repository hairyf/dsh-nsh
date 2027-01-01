import type {
  ProviderCapability,
  ProviderInfo,
  ProviderService,
  ProviderRegistration,
} from "@dsh-nsh/extensions";
import type { DshStore } from "../shared/app-store";
import type { createManagement } from "../shared/management";
import {
  accountProviderId,
  isOAuth,
  type OAuthList,
  type OAuthRoute,
} from "../shared/provider-auth";
import type { AccountView } from "../shared/contracts/account";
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
  syncAccount(authorized: boolean): void;
};
export type DirectoryProvider = Provider & { extension?: Source };
export const registeredProviders = registry<{ id: string; source: Source }>();

export function syncProviderOwners(store: DshStore, snapshot: ProviderSnapshot) {
  for (const { source } of registeredProviders.entries(store)) source.sync(snapshot);
}

export function missingChatProvider(
  management: ReturnType<typeof createManagement>,
  catalog: readonly { provider: string }[],
) {
  return registeredProviders.entries({ management }).some(({ id, source }) => {
    if (
      source.userDefined() ||
      !source.enabled() ||
      !source.configured?.() ||
      source.modelsBusy?.()
    )
      return false;
    if (catalog.some((entry) => entry.provider === id)) return false;
    return source.models?.().some((model) => model.enabled && model.capability === "chat");
  });
}

export function providerChatFilter(store: { management: ReturnType<typeof createManagement> }) {
  const checks = new Map<string, (model: string) => boolean>();
  for (const { id, source } of registeredProviders.entries(store)) {
    if (source.userDefined()) continue;
    if (!source.enabled() || source.configured?.() === false) {
      checks.set(id, () => false);
      continue;
    }
    if (!source.models && !source.resolveModel) continue;
    const entries = new Map(source.models?.().map((model) => [model.id, model]));
    checks.set(id, (model) => {
      const resolved = entries.has(model) ? undefined : source.resolveModel?.(model);
      const entry = entries.get(resolved?.id ?? model);
      const type = entry?.capability ?? resolved?.capability;
      return entry?.enabled !== false && (!type || type === "chat");
    });
  }
  return (provider: string, model: string) => checks.get(provider)?.(model) ?? true;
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
  const saved = signal(false);
  const authorized = signal(false);
  const userDefined = () => saved() || authorized();
  let receivedSnapshot = false;
  let receivedAccount = false;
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
      saved.set(snapshot.providers.some((item) => item.id === id));
    },
    syncAccount(value) {
      receivedAccount = true;
      authorized.set(value);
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
  if (store.requestAsync && isOAuth(id))
    void store
      .requestAsync<OAuthList>("providers/oauthList")
      .then((result) => {
        if (current() && !receivedAccount)
          source.syncAccount(result.providers.some((item) => item.id === id && item.authorized));
      })
      .catch(() => {});
  if (store.requestAsync && id === accountProviderId)
    void store
      .requestAsync<AccountView>("account/getState")
      .then((account) => {
        if (current() && !receivedAccount)
          source.syncAccount(account.status === "credential-stored");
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
  const occupied = new Set(saved.map((item) => item.id));
  for (const { id, source } of registeredProviders.entries(store)) {
    if (occupied.has(id) || source.userDefined() || route(id)?.authorized) continue;
    occupied.add(id);
    const entry: DirectoryProvider = {
      id,
      displayName: source.name,
      description: source.description,
      logo: source.logo,
      enabled: source.enabled(),
      protocol: "",
      baseURL: "",
      // Model refreshes must not remount the settings slot and erase its drafts.
      get models() {
        return (source.models?.() ?? []).map(({ capability, input, ...model }) => ({
          ...model,
          input: input?.slice(),
          type: capability,
        }));
      },
      extension: source,
    };
    const index = items.findIndex((item) => item.id === id);
    if (index === -1) items.push(entry);
    else items[index] = entry;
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
        const overrides = item.extension ? {} : (presets.get(item.id)?.capabilities ?? {});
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
              ...(model.readOnly ? { readOnly: true } : {}),
            },
          ];
        });
      });
    },
  };
}

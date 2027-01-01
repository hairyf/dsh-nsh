import type { ProviderModelType } from "./provider-presets";

export interface ProviderModel {
  id: string;
  readOnly?: boolean;
  type?: ProviderModelType;
  name?: string;
  enabled?: boolean;
  contextWindow?: number;
  maxTokens?: number;
  input?: string[];
  inputModalities?: string[];
  reasoningEfforts?: false | Record<string, string | null>;
  [key: string]: unknown;
}

export interface Provider {
  id: string;
  displayName?: string;
  description?: string;
  logo?: string;
  protocol: string;
  baseURL: string;
  apiKeyEnv?: string;
  hasApiKey?: boolean;
  headers?: Record<string, string>;
  enabled: boolean;
  models: ProviderModel[];
}
export interface ProviderSnapshot { providers: Provider[]; revision: number }
export interface ProviderRequest { provider: Provider; apiKey?: string }
export interface ProviderTest { ok: boolean; message: string; latencyMs: number }

export function chatModel(model: ProviderModel) {
  if (model.type && model.type !== "chat") return false;
  const inputs = model.input ?? model.inputModalities;
  return !inputs?.length || inputs.some((input) => input === "text" || input === "image");
}

export function credentialUnknown(provider?: Provider) {
  return !!provider?.apiKeyEnv && provider.hasApiKey === undefined;
}

// Discovery is additive. It must not reset edits, re-enable disabled rows or
// remove manually added models missing from the gateway's current response.
export function mergeModels(current: ProviderModel[], incoming: ProviderModel[]) {
  const ids = new Set(current.map(m => m.id));
  const result = current.slice();
  for (const model of incoming) {
    const id = model.id.trim();
    if (!id || ids.has(id)) continue;
    ids.add(id);
    result.push({ ...model, id, enabled: false });
  }
  return result;
}

export interface HeaderRow { key: number; name: string; value: string; saved?: string }
export function readHeaders(rows: HeaderRow[]) {
  const seen = new Set<string>();
  const pairs: [string, string][] = [];
  for (const row of rows) {
    const name = row.name.trim(), value = row.value.trim();
    if (!name && !value && !row.saved) continue;
    if (!/^[a-zA-Z0-9!#$%&'*+.^_`|~-]+$/.test(name) || seen.has(name.toLowerCase()) ||
      /[\r\n]/.test(row.value) || (!value && row.saved !== name)) return null;
    seen.add(name.toLowerCase());
    pairs.push([name, value]);
  }
  return Object.fromEntries(pairs) as Record<string, string>;
}

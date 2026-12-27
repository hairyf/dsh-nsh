// Offline, read-only checks for the same data the client imports. See docs/provider-data.md.
import assert from "node:assert/strict";
import { assets, models, providers } from "../client/app/features/providers/brand-assets";
import { catalog } from "../client/shared/provider-presets.data";

const args = Bun.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--check")) {
  throw new Error("Usage: bun scripts/check-provider-data.ts [--check]");
}

// OAuth client IDs and endpoint names are public metadata; grants and keys are not.
function credential(key: string) {
  return /^(?:apiKey|xApiKey|accessToken|refreshToken|token|clientSecret|secret|password|cookie|authorization|headers|credentials)$/i.test(
    key.replaceAll(/[-_]/g, ""),
  );
}

function checkPublicData(value: unknown, path: string): void {
  if (typeof value === "string" && /^https?:\/\//i.test(value)) {
    const url = new URL(value);
    assert(
      !url.username && !url.password && ![...url.searchParams.keys()].some(credential),
      `Unexpected credentials in URL at ${path}`,
    );
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      assert(!credential(key), `Unexpected credential field at ${path}.${key}`);
      checkPublicData(child, `${path}.${key}`);
    }
  }
}

checkPublicData(catalog, "catalog");
assert(catalog.length && models.length, "Missing provider data or model icon rules");
const ids = new Set<string>();
let modelCount = 0;
for (const provider of catalog) {
  const { id, icon, settings } = provider;
  assert(id && !ids.has(id), `Missing or duplicate provider ID: ${id}`);
  ids.add(id);
  assert(icon && Object.hasOwn(providers, icon), `Missing brand mapping for ${id}`);
  const unavailable =
    settings?.authType !== "oauthDeviceFlow" &&
    (!provider.api || !provider.baseURL || !!settings?.authType);
  assert(provider.unavailable === unavailable, `Inconsistent availability for ${id}`);
  const modelIds = new Set<string>();
  for (const model of provider.models) {
    const name = `${id}/${model.id}`;
    assert(model.id && !modelIds.has(model.id), `Missing or duplicate model ID: ${name}`);
    modelIds.add(model.id);
    assert(
      model.providerId === icon && typeof model.enabled === "boolean",
      `Invalid model: ${name}`,
    );
    assert(
      model.contextWindow === model.contextWindowTokens && model.maxTokens === model.maxOutput,
      `Inconsistent model limits: ${name}`,
    );
    modelCount++;
  }
}

// The connection screen also uses DeepSeekColor directly, outside the icon lookup.
const used = new Set(["DeepSeekColor", ...Object.values(providers)]);
for (const [patterns, key] of models) {
  assert(
    patterns.length && patterns.every((p) => p instanceof RegExp && !p.global && !p.sticky),
    `Invalid or stateful model icon rule: ${key}`,
  );
  used.add(key);
}
for (const key of used) {
  assert(Object.hasOwn(assets, key), `Missing brand asset: ${key}`);
}
for (const [key, image] of Object.entries(assets)) {
  assert(used.has(key), `Unused brand asset: ${key}`);
  if (key === "NearToken") {
    assert(image.startsWith("data:image/png;base64,iVBORw0KGgo"), "Invalid NearToken PNG");
  } else {
    assert(image.startsWith("<svg") && image.endsWith("</svg>"), `Invalid SVG: ${key}`);
    assert(
      !/<(?:script|foreignObject)\b|\b(?:on\w+|href|src)\s*=|url\((?!#)/i.test(image),
      `Unexpected active or external SVG content: ${key}`,
    );
  }
}

console.log(
  `${ids.size} providers, ${modelCount} visible models, ${Object.keys(providers).length} brand mappings, ${models.length} model rules, ${used.size} assets`,
);

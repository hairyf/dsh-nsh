import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { assets, models, providers } from "../client/app/features/providers/brand-assets";
import { providerPatches } from "../config/providers";
import { providerCatalog, renderCatalog } from "./provider-catalog";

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
    assert(URL.canParse(value), `Invalid URL at ${path}`);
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

checkPublicData(providerPatches, "patches");
const catalog = providerCatalog(providerPatches);
checkPublicData(catalog, "catalog");
assert(catalog.length && models.length, "Missing provider data or model icon rules");
const ids = new Set<string>();
let modelCount = 0;
for (const provider of catalog) {
  const { id, icon, settings } = provider;
  assert(/^[a-z][a-z0-9-]*$/.test(id) && !ids.has(id), `Invalid or duplicate provider ID: ${id}`);
  ids.add(id);
  assert(icon && provider.name, `Missing brand identity for ${id}`);
  if (!provider.unavailable && settings?.authType !== "oauthDeviceFlow") {
    assert(provider.api && /^https?:\/\//i.test(provider.baseURL), `Missing endpoint for ${id}`);
    const url = new URL(provider.baseURL);
    assert(!url.search && !url.hash, `Unexpected query or fragment in endpoint for ${id}`);
  }
  const modelIds = new Set<string>();
  for (const [modelId, name, type, enabled, context, output] of provider.models) {
    const key = `${id}/${modelId}`;
    assert(modelId && !modelIds.has(modelId), `Missing or duplicate model ID: ${key}`);
    modelIds.add(modelId);
    assert(name && type && typeof enabled === "boolean", `Invalid model: ${key}`);
    for (const limit of [context, output]) {
      assert(
        limit === null || (Number.isSafeInteger(limit) && limit > 0),
        `Invalid model limit: ${key}`,
      );
    }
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
  if (key === "NearToken" || key === "QQColor") {
    assert(image.startsWith("data:image/png;base64,iVBORw0KGgo"), `Invalid ${key} PNG`);
  } else {
    assert(image.startsWith("<svg") && image.endsWith("</svg>"), `Invalid SVG: ${key}`);
    assert(
      !/<(?:script|foreignObject)\b|\b(?:on\w+|href|src)\s*=|url\((?!#)/i.test(image),
      `Unexpected active or external SVG content: ${key}`,
    );
  }
}

const target = new URL("../client/shared/provider-presets.data.ts", import.meta.url);
const current = existsSync(target) ? readFileSync(target, "utf8").replaceAll("\r\n", "\n") : "";
const generated = renderCatalog(catalog);
if (current !== generated) {
  if (args.includes("--check"))
    throw new Error("Provider catalog is stale. Run bun scripts/check-provider-data.ts.");
  writeFileSync(target, generated);
}

console.log(
  `${ids.size} providers, ${modelCount} visible models, ${Object.keys(providers).length} brand mappings, ${models.length} model rules, ${used.size} assets`,
);

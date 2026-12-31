import { expect, test } from "bun:test";
import { isAiModelVisible, LOBE_DEFAULT_MODEL_LIST } from "model-bank";
import { getDefaultModelProviderList } from "model-bank/modelProviders";
import { providerPatches } from "../../../config/providers";
import { providerCatalog } from "../../../scripts/provider-catalog";
import { catalogEfforts, providerPresets } from "../../shared/provider-presets";

const presets = new Map(providerPresets.map((p) => [p.id, p]));
const visible = LOBE_DEFAULT_MODEL_LIST.filter(isAiModelVisible);

test("reference grid retains order, localized descriptions and all visible model types", () => {
  for (const source of getDefaultModelProviderList()) {
    const patch = providerPatches[source.id];
    const id = patch?.id ?? source.id;
    expect(presets.has(id)).toBe(true);
    const fromBank = visible.filter((m) => m.providerId === source.id);
    expect(
      presets
        .get(id)
        ?.models.slice(0, fromBank.length)
        .map((m) => [m.id, m.type]),
    ).toEqual(fromBank.map((m) => [m.id, patch?.models?.[m.id]?.type ?? m.type]));
  }
  expect(providerPresets.length).toBe(presets.size);
  expect(providerPresets.slice(0, 5).map((p) => p.icon)).toEqual([
    "deepseek",
    "anthropic",
    "google",
    "glmcodingplan",
    "kimicodingplan",
  ]);
  expect(providerPresets.filter((p) => p.enabled).map((p) => p.icon)).toEqual([
    "deepseek",
  ]);
  const models = providerPresets.flatMap((p) => p.models);
  expect(models.length).toBeGreaterThanOrEqual(visible.length);
  expect(models.filter((m) => m.type === "asr").every((m) => m.input?.join() === "audio")).toBe(
    true,
  );
  for (const id of ["google", "openai"]) {
    expect(presets.get(id)?.capabilities).toMatchObject({ asr: true, realtime: true });
  }
  for (const p of providerPresets) {
    expect(p.id).toMatch(/^[a-z][a-z0-9-]*$/);
    if (providerPatches[p.icon!]?.description) expect(p.description).toBeTruthy();
    expect(new Set(p.models.map((m) => m.id)).size).toBe(p.models.length);
    expect(p.models.every((m) => typeof m.enabled === "boolean" && m.providerId === p.icon)).toBe(
      true,
    );
  }
});

test("special providers are visible without claiming runtime support", () => {
  expect(presets.has("neartoken")).toBe(false);
  for (const id of ["bedrock", "vertexai", "azure"]) {
    expect(presets.get(id)?.unavailable).toBe(true);
  }
  const oauth = providerPresets.filter((p) => p.settings?.authType === "oauthDeviceFlow");
  expect(oauth.map((p) => p.id).sort()).toEqual(["chatgpt", "githubcopilot", "supergrok"]);
  expect(oauth.every((p) => !p.unavailable)).toBe(true);
  expect(presets.get("xai-custom")?.icon).toBe("xai");
  expect(presets.has("xai")).toBe(false);
  for (const p of providerPresets.filter((p) => !p.unavailable && !oauth.includes(p))) {
    expect([
      "openai-completions",
      "openai-responses",
      "anthropic-messages",
      "google-generative-ai",
    ]).toContain(p.api);
    const url = new URL(p.baseURL);
    if (url.protocol !== "https:") {
      expect(url.protocol).toBe("http:");
      expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
    }
    expect(url.username + url.password + url.search + url.hash).toBe("");
  }
  expect(presets.get("openai")?.supportsResponses).toBe(true);
  expect(presets.get("kimicodingplan")?.supportsFetch).toBe(false);
  expect(presets.get("kimicodingplan")?.checkModel).toBe("kimi-k2.5");
  expect(presets.get("google")?.supportsFetch).toBe(true);
  expect(presets.get("google")?.supportsProxy).toBe(true);
  expect(presets.get("google")?.checkModel).toBe("gemini-3-flash-preview");
  expect(presets.get("glmcodingplan")?.codingPlan).toBe(true);
});

test("DeepSeek retains four enabled V4 rows, capacities and vision inputs without using reserved ID", () => {
  expect(presets.has("deepseek")).toBe(false);
  const p = presets.get("deepseek-custom")!;
  expect(p.baseURL).toBe("https://api.deepseek.com");
  expect(p.api).toBe("openai-completions");
  expect(p.supportsHeaders).toBe(false);
  expect(p.models.map((m) => m.id)).toEqual([
    "deepseek-flash",
    "deepseek-v4-flash",
    "deepseek-v4-pro",
    "deepseek-v4-flash-vision-exp",
  ]);
  expect(p.models.every((m) => m.enabled && m.maxTokens === 393216)).toBe(true);
  expect(p.models.map((m) => m.contextWindow)).toEqual([1000000, 1048576, 1048576, 1048576]);
  expect(p.models.map((m) => m.input)).toEqual([
    ["text", "image"],
    ["text"],
    ["text"],
    ["text", "image"],
  ]);
});

test("Anthropic preserves default model switches and Messages endpoint", () => {
  const p = presets.get("anthropic")!;
  expect(p.baseURL).toBe("https://api.anthropic.com");
  expect(p.api).toBe("anthropic-messages");
  expect(p.supportsHeaders).toBe(true);
  const models = visible.filter((m) => m.providerId === "anthropic");
  expect(p.models.filter((m) => m.enabled).map((m) => m.id)).toEqual(
    models.filter((m) => m.enabled).map((m) => m.id),
  );
});

test("patches add and override providers, models and individual capabilities", () => {
  const patched = providerCatalog({
    ...providerPatches,
    deepseek: {
      ...providerPatches.deepseek,
      name: "Patched",
      capabilities: { realtime: false },
      models: {
        "deepseek-flash": { enabled: false, capabilities: { vision: false } },
        "extra-live": { type: "realtime", enabled: true },
      },
    },
    acme: {
      name: "Acme",
      api: "openai-completions",
      baseURL: "https://example.org/v1",
      models: { custom: { enabled: true, capabilities: { vision: true } } },
    },
  });
  const deepseek = patched.find((p) => p.id === "deepseek-custom")!;
  expect(deepseek.name).toBe("Patched");
  expect(deepseek.capabilities).toEqual({ chat: true, realtime: false });
  const flash = deepseek.models.find(([id]) => id === "deepseek-flash")!;
  expect(flash[3]).toBe(false);
  expect(flash[6]).toMatchObject({ vision: false, reasoning: true });
  expect(deepseek.models.at(-1)?.slice(0, 4)).toEqual([
    "extra-live",
    "extra-live",
    "realtime",
    true,
  ]);
  const acme = patched.find((p) => p.id === "acme")!;
  expect(acme.unavailable).toBe(false);
  expect(acme.models[0]).toEqual(["custom", "custom", "chat", true, null, null, { vision: true }]);
  expect(
    visible.find((m) => m.id === "deepseek-flash" && m.providerId === "deepseek")?.abilities
      ?.vision,
  ).toBe(true);
});

test("DeepSeek model-bank effort levels retain the provider's wire values", () => {
  const flash = presets.get("deepseek-custom")!.models[0];
  for (const override of [false, { high: "custom" }] as const) {
    expect(catalogEfforts({ ...flash, reasoningEfforts: override }, "openai-completions")).toEqual(
      override,
    );
  }
  for (const model of presets.get("deepseek-custom")!.models) {
    expect(model.reasoningEfforts).toEqual({ off: "none", low: "low", high: "high", max: "max" });
  }
});

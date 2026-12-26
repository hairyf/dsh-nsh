import { expect, test } from "bun:test";
import { catalogEfforts, providerPresets } from "../../shared/provider-presets";

const presets = new Map(providerPresets.map((p) => [p.id, p]));

test("reference grid retains order, localized descriptions and all visible model types", () => {
  expect(presets.size).toBe(80);
  expect(providerPresets.length).toBe(presets.size);
  expect(providerPresets.slice(0, 6).map((p) => p.icon)).toEqual([
    "neartoken",
    "deepseek",
    "anthropic",
    "google",
    "glmcodingplan",
    "kimicodingplan",
  ]);
  expect(providerPresets.filter((p) => p.enabled).map((p) => p.icon)).toEqual([
    "neartoken",
    "deepseek",
  ]);
  const models = providerPresets.flatMap((p) => p.models);
  expect(models.filter((m) => m.type === "chat")).toHaveLength(1711);
  expect(models.filter((m) => m.type === "asr")).toHaveLength(3);
  for (const p of providerPresets) {
    expect(p.id).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(p.description && p.descriptionEn).toBeTruthy();
    expect(new Set(p.models.map((m) => m.id)).size).toBe(p.models.length);
    expect(p.models.every((m) => typeof m.enabled === "boolean" && m.providerId === p.icon)).toBe(
      true,
    );
  }
});

test("special providers are visible without claiming runtime support", () => {
  for (const id of [
    "neartoken",
    "bedrock",
    "vertexai",
    "azure",
  ]) {
    expect(presets.get(id)?.unavailable).toBe(true);
  }
  const oauth = providerPresets.filter(p => p.settings?.authType === "oauthDeviceFlow");
  expect(oauth.map(p => p.id).sort()).toEqual(["chatgpt", "githubcopilot", "supergrok"]);
  expect(oauth.every(p => !p.unavailable)).toBe(true);
  expect(presets.get("xai-custom")?.icon).toBe("xai");
  expect(presets.has("xai")).toBe(false);
  for (const p of providerPresets.filter((p) => !p.unavailable && !oauth.includes(p))) {
    expect(["openai-completions", "anthropic-messages", "google-generative-ai"]).toContain(p.api);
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
  expect(p.models).toHaveLength(15);
  expect(p.models.filter((m) => m.enabled)).toHaveLength(12);
});

test("DeepSeek model-bank effort levels retain the provider's wire values", () => {
  const flash = presets.get("deepseek-custom")!.models[0];
  for (const override of [false, { high: "custom" }] as const) {
    expect(catalogEfforts({ ...flash, reasoningEfforts: override }, "openai-completions")).toEqual(override);
  }
  for (const model of presets.get("deepseek-custom")!.models) {
    expect(model.reasoningEfforts).toEqual({ off: "none", low: "low", high: "high", max: "max" });
  }
});

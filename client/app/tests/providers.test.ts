import { expect, open, test } from "nsh/test";

const desktop = () => open("./providers.fixture.tsx", { platform: "windows", width: 900, height: 1100, reducedMotion: true });

test("desktop grid, search alignment and full-height DeepSeek detail", async () => {
  const app = await desktop();
  await app.waitFor("id:provider-deepseek-custom");
  const first = app.layout("id:card-neartoken")!, second = app.layout("id:card-anthropic")!, third = app.layout("id:card-google")!;
  expect(first.y === second.y && second.y === third.y && first.x < second.x && second.x < third.x).toBe(true);
  const icon = app.layout("id:provider-search-icon")!, input = app.layout("id:provider-search")!;
  expect(Math.abs(icon.y + icon.height / 2 - input.y - input.height / 2) < 2).toBe(true);
  await app.hover("id:provider-deepseek-custom");
  await app.press("id:provider-deepseek-custom");
  await app.waitFor("id:provider-key");
  expect(app.layout("id:provider-detail")!.height > 450).toBe(true);
  expect(app.layout("id:provider-endpoint")!.width > 400).toBe(true);
  expect(app.shows("id:headers-toggle")).toBe(false);
  await app.waitFor("id:model-edit-deepseek-v4-flash");
  await app.press("id:provider-back");
  await app.waitFor("id:provider-search");
});

test("gateway discovery and API key write are independent", async () => {
  const app = await desktop();
  await app.waitFor("id:provider-gateway");
  await app.press("id:provider-gateway");
  await app.type("id:provider-key", "test-only");
  await app.press("id:model-fetch");
  await app.waitFor("text:4:gateway:2:openai-completions:unchanged");
  await app.press("id:key-save");
  await app.waitFor("text:5:gateway:2:openai-completions:key");
});

test("OpenAI saves the key, provider switch and transcription choices independently", async () => {
  const app = await desktop();
  await app.waitFor("id:provider-openai");
  await app.press("id:provider-openai");
  await app.type("id:provider-key", "test-only");
  await app.press("id:key-save");
  await app.waitFor("text:4:false:true:2");
  await app.waitFor("text:Configured");
  await app.press("role:switch[Enable OpenAI]");
  await app.waitFor("text:5:true:false:2");
  await app.press("id:model-tab-asr");
  await app.press("role:switch[Whisper]");
  await app.waitFor("text:6:true:false:1");
  await app.press("id:model-edit-whisper-1");
  expect(app.shows("text:Input types")).toBe(false);
  expect(app.shows("id:reasoning-info")).toBe(false);
});

test("a stale revision reloads and a previous device cannot finish saving on the new one", async () => {
  const app = await open("./provider-conflict.fixture.tsx", {
    platform: "android",
    width: 360,
    height: 840,
    colorScheme: "dark",
    reducedMotion: true,
    clock: {},
  });
  await app.waitFor("text:Status unknown. Retry");
  expect(app.shows("text:Not configured")).toBe(false);
  await app.type("id:provider-key", "test-only");
  await app.press("id:key-save");
  await app.waitFor("text:Settings changed. Review the latest settings and retry.");
  await app.press("id:key-save");
  await app.waitFor("text:waiting 2");
  await app.press("role:alert >> label:Close");
  await app.waitFor("role:alert", { state: "gone" });
  await app.press("text:Switch device");
  await app.waitFor("text:Not configured");
  await app.press("text:Complete previous save");
  expect(app.shows("text:Configured")).toBe(false);
  expect(app.value("id:provider-key")).toBe("");
});

test("phone shows a single column and protects unsaved changes", async () => {
  const app = await open("./providers.fixture.tsx", { platform: "android", width: 360, height: 780, reducedMotion: true });
  await app.waitFor("id:provider-gateway");
  expect(app.layout("id:card-gateway")!.y > app.layout("id:card-deepseek-custom")!.y).toBe(true);
  await app.press("id:provider-gateway");
  await app.waitFor("id:provider-key");
  expect(app.layout("id:provider-key")!.width > 230).toBe(true);
  await app.type("id:provider-key", "test-only");
  await app.press("id:provider-back");
  await app.press("text:Discard");
  await app.waitFor("id:provider-search");
});

test("custom provider is created in a dialog", async () => {
  const app = await desktop();
  await app.waitFor("id:provider-gateway");
  await app.press("id:provider-add");
  await app.type("id:provider-add-id", "local-test");
  await app.type("id:provider-add-base-url", "https://example.invalid/v1");
  await app.press("id:provider-add-create");
  await app.waitFor("id:provider-detail");
  await app.waitFor("text:local-test");
});

test("narrow model editor gives both capacity fields a full row", async () => {
  const app = await open("./providers.fixture.tsx", { platform: "android", width: 360, height: 880, colorScheme: "light", reducedMotion: true });
  await app.waitFor("id:provider-gateway");
  await app.press("id:provider-gateway");
  await app.press("id:model-add");
  await app.waitFor("id:model-contextWindow");
  const context = app.layout("id:model-contextWindow")!;
  const output = app.layout("id:model-maxTokens")!;
  expect(output.y >= context.y + context.height).toBe(true);
  expect(output.width > 200).toBe(true);
});

test("official model dialog accepts custom IDs and token capacities", async () => {
  const app = await desktop();
  await app.waitFor("id:provider-gateway");
  await app.press("id:provider-gateway");
  await app.press("id:model-add");
  await app.type("id:model-id", "custom/one");
  await app.type("id:model-contextWindow", "256K");
  await app.press("id:model-save");
  await app.waitFor("text:4:gateway:2:openai-completions:unchanged");
});

test("DeepSeek offers account and key; NearToken alone is marked unsupported", async () => {
  const app = await desktop();
  await app.waitFor("id:auth-status-deepseek-custom >> text:Not configured");
  await app.waitFor("id:provider-gateway");
  expect(app.shows("id:auth-status-gateway")).toBe(false);
  expect(app.shows("id:auth-status-anthropic")).toBe(false);
  await app.waitFor("id:auth-status-neartoken >> text:Not supported yet");
  await app.press("id:provider-deepseek-custom");
  await app.waitFor("id:provider-key");
  await app.press("id:deepseek-login");
  await app.waitFor("id:account-dialog");
});

test("ChatGPT device sign-in keeps the card free of status labels and sign-out requires confirmation", async () => {
  const app = await desktop();
  await app.waitFor("id:provider-search");
  await app.type("id:provider-search", "ChatGPT");
  await app.press("id:provider-chatgpt");
  expect(app.shows("id:provider-key")).toBe(false);
  await app.press("id:oauth-login");
  await app.waitFor("text:ABCD-TEST");
  await app.press("text:Refresh status");
  await app.waitFor("text:Signed in");
  await app.press("id:provider-back");
  await app.waitFor("id:provider-chatgpt");
  expect(app.shows("id:auth-status-chatgpt")).toBe(false);
  await app.press("id:provider-chatgpt");
  await app.press("id:oauth-logout");
  await app.press("text:Confirm sign-out");
  await app.waitFor("id:oauth-login");
});

test("offline presets render immediately and sync in place on reconnect", async () => {
  const app = await open("./providers-offline.fixture.tsx", { platform: "windows", width: 900, height: 1100, reducedMotion: true });
  await app.waitFor("id:provider-deepseek-custom");
  expect(app.shows("id:auth-status-deepseek-custom")).toBe(false);
  await app.waitFor("id:auth-status-neartoken >> text:暂不支持");
  await app.press("id:provider-deepseek-custom");
  await app.waitFor("id:model-edit-deepseek-v4-flash");
  await app.press("text:连接");
  await app.waitFor("id:auth-status-deepseek-custom >> text:已配置");
  expect(app.value("id:provider-endpoint")).toBe("https://example.invalid");
});

test("DeepSeek Flash opens with catalog reasoning levels and keeps them on save", async () => {
  const app = await desktop();
  await app.waitFor("id:provider-deepseek-custom");
  await app.press("id:provider-deepseek-custom");
  await app.press("id:model-edit-deepseek-flash");
  await app.waitFor("id:reasoning-info");
  for (const level of ["off", "low", "high", "max"]) expect(app.shows(`text:${level}`)).toBe(true);
  expect(app.shows("text:medium")).toBe(false);
  await app.press("id:model-save");
  await app.waitFor("text:4:deepseek-custom:4:openai-completions:unchanged");
  await app.press("id:model-edit-deepseek-flash");
  await app.waitFor("text:max");
  await app.press("role:switch[Reasoning levels]");
  await app.press("id:model-save");
  await app.waitFor("text:5:deepseek-custom:4:openai-completions:unchanged");
  await app.press("id:model-edit-deepseek-flash");
  await app.waitFor("id:reasoning-info");
  expect(app.shows("text:max")).toBe(false);
});

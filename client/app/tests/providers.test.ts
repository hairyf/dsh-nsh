import { expect, open, test } from "nsh/test";

const desktop = () => open("./providers.fixture.tsx", { platform: "windows", width: 900, height: 1100, reducedMotion: true });

for (const timeout of [false, true]) {
  test(
    "Provider grouping keeps the registered chat route usable " +
      (timeout ? "on error" : "while refreshing"),
    async () => {
      const app = await open("./provider-catalog.fixture.tsx", {
        platform: timeout ? "android" : "windows",
        width: timeout ? 390 : 1200,
        height: 880,
        reducedMotion: true,
        host: { params: { timeout } },
      });
      await app.waitFor("text:primary/start,Demo.Cloud/chat");
      await app.press("id:chat-model");
      if (app.shows("id:chat-model-options")) await app.press("id:chat-model-options");
      await app.waitFor(timeout ? "text:Provider timed out" : "text:Loading models…");
      await app.press("id:model-group-provider");
      await app.press("id:conversation-choice-dialog >> text:Demo Studio");
      expect(app.shows("role:option[video @ Demo]")).toBe(false);
      await app.press("role:option[chat @ Demo]");
      await app.waitFor("text:Selected Demo.Cloud/chat");
    },
  );
}

test("An extension owns an unused preset until unload, including its read-only models", async () => {
  const app = await open("./provider-registration.fixture.tsx", {
    platform: "windows",
    width: 900,
    height: 850,
    reducedMotion: true,
    host: { params: { preset: true } },
  });
  await app.waitFor("text:Demo card");
  expect(app.count("id:card-chatgpt")).toBe(1);
  await app.press("role:switch[Enable Demo cloud]");
  await app.press("id:provider-chatgpt");
  await app.waitFor("text:Demo detail");
  await app.press("id:model-tab-embedding");
  await app.waitFor("text:Read only");
  expect(app.shows("role:switch[Reference]")).toBe(false);
  await app.press("id:model-fetch");
  await app.waitFor("text:Reloaded demo");
  await app.press("id:provider-back");
  await app.press("id:registration");
  await app.waitFor("id:card-chatgpt");
  expect(app.shows("text:Demo card")).toBe(false);
});

test("A linked account owns its preset before an extension", async () => {
  const app = await open("./provider-registration.fixture.tsx", {
    platform: "windows",
    width: 900,
    height: 850,
    reducedMotion: true,
    host: { params: { preset: true, authorized: true } },
  });
  await app.waitFor("id:card-chatgpt");
  await app.waitFor("text:Personal gateway");
  expect(app.shows("text:Demo card")).toBe(false);
  await app.press("id:provider-chatgpt");
  await app.waitFor("text:Signed in");
  expect(app.shows("text:Demo detail")).toBe(false);
});

test("saved user settings take priority over an extension with the same ID", async () => {
  const app = await open("./provider-registration.fixture.tsx", {
    platform: "windows",
    width: 900,
    height: 850,
    reducedMotion: true,
  });
  await app.waitFor("text:Personal gateway");
  expect(app.shows("text:Override")).toBe(false);
  expect(app.shows("text:Wrong identity")).toBe(false);
  await app.press("id:provider-existing");
  await app.waitFor("id:provider-endpoint");
  expect(app.value("id:provider-endpoint")).toBe("https://example.invalid/v1");
});

test("model menu contributions open a keyed pane next to the model and preserve trailing actions", async () => {
  const app = await open("./provider-registration.fixture.tsx", {
    platform: "windows",
    width: 900,
    height: 850,
    reducedMotion: true,
  });
  await app.press("id:chat-model");
  await app.waitFor("id:demo-group");
  const rows = [
    "id:chat-model-options",
    "id:demo-group",
    "id:chat-effort-options",
    "text:Other",
  ].map((id) => app.layout(id)!.y);
  expect(rows).toEqual(rows.slice().sort((a, b) => a - b));
  await app.press("id:demo-group");
  await app.press("id:demo-option");
  await app.waitFor("text:Selected demo-session");
  expect(app.shows("id:demo-option")).toBe(false);
});

test("a default-off extension without a setter retains the explicit setting across reactivation", async () => {
  const app = await open("./provider-registration.fixture.tsx", {
    platform: "windows",
    width: 900,
    height: 850,
    reducedMotion: true,
  });
  await app.waitFor("id:provider-search");
  await app.type("id:provider-search", "Sample");
  await app.waitFor("text:Sample off");
  await app.waitUntil(() => app.enabled("role:switch[Enable Sample]"));
  await app.press("role:switch[Enable Sample]");
  await app.waitFor("text:Sample on");
  await app.press("id:registration");
  await app.waitFor("text:No providers found");
  await app.press("id:registration");
  await app.waitFor("text:Sample on");
});

for (const [platform, width, colorScheme] of [
  ["windows", 1024, "light"],
  ["android", 360, "dark"],
] as const) {
  test("provider registration, explicit disable and cleanup on " + platform, async () => {
    const app = await open("./provider-registration.fixture.tsx", {
      platform,
      width,
      colorScheme,
      height: 870,
      reducedMotion: true,
    });
    await app.waitFor("id:card-example");
    await app.type("id:provider-search", "Remote demo");
    await app.waitFor("text:Enabled providers");
    expect(app.shows("id:card-deepseek-custom")).toBe(false);
    await app.press("role:switch[Enable Example]");
    await app.waitFor("text:Paused");
    await app.waitFor("text:Disabled providers");
    await app.press("id:provider-example");
    await app.press("id:load-example");
    await app.waitFor("text:Loaded /example/status");
    await app.press("role:switch[Example model]");
    await app.waitFor("text:Not selected");
    await app.press("id:model-fetch");
    await app.waitFor("text:Selected");
    expect(app.shows("text:Not selected")).toBe(false);
    await app.press("id:provider-back");
    await app.press("id:provider-example");
    await app.press("id:registration");
    await app.waitFor("text:No providers found");
    expect(app.shows("id:load-example")).toBe(false);
    await app.press("id:registration");
    await app.waitFor("text:Paused");
    expect(app.shows("id:card-example")).toBe(true);
  });
}

test("desktop grid, search alignment and full-height DeepSeek detail", async () => {
  const app = await desktop();
  await app.waitFor("id:provider-deepseek-custom");
  const first = app.layout("id:card-anthropic")!,
    second = app.layout("id:card-google")!,
    third = app.layout("id:card-glmcodingplan")!;
  expect(
    first.y === second.y && second.y === third.y && first.x < second.x && second.x < third.x,
  ).toBe(true);
  const icon = app.layout("id:provider-search-icon")!,
    input = app.layout("id:provider-search")!;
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
  });
  await app.waitFor("text:Status unknown. Retry");
  expect(app.shows("text:Not configured")).toBe(false);
  await app.type("id:provider-key", "test-only");
  await app.press("id:key-save");
  await app.waitFor("text:Settings changed. Review the latest settings and retry.");
  await app.press("role:button[Close]");
  await app.waitFor("text:Settings changed. Review the latest settings and retry.", {
    state: "gone",
  });
  await app.press("id:key-save");
  await app.waitFor("text:waiting 2");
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

test("a new custom provider uses its key once for model discovery", async () => {
  const app = await desktop();
  await app.waitFor("id:provider-gateway");
  await app.press("id:provider-add");
  await app.type("id:provider-add-id", "local-test");
  await app.type("id:provider-add-base-url", "https://example.invalid/v1");
  await app.type("id:provider-add-api-key", "fixture-only");
  await app.press("id:provider-add-create");
  await app.waitFor("id:provider-detail");
  await app.waitFor("text:local-test");
  expect(app.value("id:provider-key")).toBe("");
  await app.press("id:model-fetch");
  await app.waitFor("text:5:local-test:2:openai-completions:unchanged");
  await app.press("id:model-fetch");
  await app.waitFor("text:Could not fetch models. Re-enter the API key and retry.");
});

for (const id of ["retry-test", "conflict-test", "model-conflict"]) {
  test(
    "custom provider retries a failed key write only for unchanged settings: " + id,
    async () => {
      const app = await desktop();
      await app.waitFor("id:provider-gateway");
      await app.press("id:provider-add");
      await app.type("id:provider-add-id", id);
      await app.press("text:Import legacy channel without keys");
      await app.press("text:Legacy");
      await app.type("id:provider-add-api-key", "fixture-only");
      await app.press("id:provider-add-create");
      await app.waitFor("text:Settings saved. Check the key and retry updating it.");
      await app.press("role:button[Close]");
      await app.press("id:provider-add-create");
      if (id !== "retry-test") {
        await app.waitFor("text:Provider ID already exists.");
      } else {
        await app.waitFor("id:provider-detail");
        await app.waitFor("text:Configured");
      }
    },
  );
}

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

test("DeepSeek offers account and key without a placeholder for an absent extension", async () => {
  const app = await desktop();
  await app.waitFor("id:auth-status-deepseek-custom >> text:Not configured");
  await app.waitFor("id:provider-gateway");
  expect(app.shows("id:auth-status-gateway")).toBe(false);
  expect(app.shows("id:auth-status-anthropic")).toBe(false);
  expect(app.shows("id:card-neartoken")).toBe(false);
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
  expect(app.shows("id:card-neartoken")).toBe(false);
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

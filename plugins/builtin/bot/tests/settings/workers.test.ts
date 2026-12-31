import { expect, open, test } from "nsh/test";
const fixture = "../fixtures/visual.fixture.tsx";
const desktop = {
  width: 1456,
  height: 1080,
  platform: "windows",
  reducedMotion: true,
  host: { params: { workers: true } },
} as const;

test("DS Bot alpha.5: default mode, worker profiles and rest hours", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:bot-details");
  await app.press("id:desktop-title-search");
  await app.type("id:bot-search", "设置");
  await app.press("id:bot-search >> text:设置");
  await app.press("id:settings-nav-ds-bot-models");
  await app.waitFor("id:bot-default-worker-model");
  await app.press("text:路由模式");
  await app.press("id:bot-mode-new");
  await app.waitFor("id:bot-mode-apply");
  await app.press("id:bot-mode-apply");
  await app.press("id:bot-mode-switch");
  await app.waitFor("text:已切换 6 个 Bot");
  await app.press("id:bot-profile-add");
  await app.type("id:bot-profile-id", "Research");
  await app.press("id:bot-profile-model");
  await app.press("id:model-group-provider");
  await app.press("text:DeepSeek");
  await app.press("text:deepseek/deepseek-v4-flash");
  await app.press("id:bot-profile-save");
  await app.waitFor("id:bot-profile-edit-research");
  await app.press("id:bot-profile-edit-research");
  await app.press("id:bot-profile-remove");
  await app.waitFor("id:bot-profile-edit-research", { state: "gone" });
  await app.press("id:settings-nav-ds-bot-memory");
  await app.waitFor("text:休息后开启新对话段（小时）");
  await app.waitFor("text:12");
});

test("DS Bot alpha.5: code mode follows host, Workers open from the conversation drawer", async () => {
  const app = await open(fixture, {
    ...desktop,
    colorScheme: "dark",
    host: { params: { workers: true, delayedInspection: true } },
  });
  await app.waitFor("id:bot-details");
  await app.press("id:bot-details");
  await app.press("id:bot-edit-settings");
  await app.waitFor("text:路由模式");
  expect(app.shows("id:bot-code-mode")).toBe(false);
  await app.press("text:路由模式");
  await app.press("id:bot-work-mode-confirm");
  await app.waitFor("id:bot-tab-workers");
  await app.press("id:bot-tab-workers");
  await app.waitFor("text:暂无工作会话。");
  await app.press("id:bot-detail-add");
  await app.press("id:bot-worker-new");
  await app.type("id:bot-worker-message", "Check release");
  await app.press("id:bot-worker-send");
  await app.waitFor("id:bot-worker-stop");
  await app.waitFor("id:bot-title-workers");
  await app.press("id:bot-close-details");
  await app.press("id:bot-details");
  await app.waitFor("id:bot-worker-ws_test");
  await app.press("id:bot-worker-ws_test");
  await app.waitFor("id:bot-worker-stop");
  await app.press("id:bot-worker-stop");
  await app.waitFor("text:已停止");
  await app.waitFor("text:Latest step");
  await app.wait(150);
  expect(app.shows("text:Stale step")).toBe(false);
  expect(app.shows("id:bot-title-workers")).toBe(false);
  await app.press("id:bot-worker-back");
  await app.waitFor("id:bot-worker-ws_test");
  await app.press("id:bot-worker-ws_test");
  await app.waitFor("text:已停止");
});

test("DS Bot alpha.5: Android Back, close and reopen keep a Worker order separate", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    reducedMotion: true,
    host: { params: { workers: true, router: true, delayedStart: true } },
  });
  await app.waitFor("id:bot-main");
  await app.press("id:bot-main");
  await app.waitFor("id:bot-input");
  await app.type("id:bot-input", "main draft");
  await app.press("id:bot-details");
  await app.waitFor("id:bot-tab-workers");
  await app.press("id:bot-tab-workers");
  await app.press("id:bot-detail-add");
  await app.press("id:bot-worker-new");
  await app.waitFor("id:bot-worker-message");
  expect(app.layout("id:bot-order-model")?.clipped).toBe(false);
  await app.type("id:bot-worker-message", "worker draft");
  await app.press("id:bot-worker-send");
  await app.back();
  await app.waitFor("text:暂无工作会话。");
  await app.press("id:bot-close-details");
  await app.waitFor("id:bot-input");
  expect(app.value("id:bot-input")).toBe("main draft");
  await app.press("id:bot-details");
  await app.press("id:bot-detail-add");
  await app.press("id:bot-worker-new");
  await app.waitFor("id:bot-worker-message");
  await app.wait(2100);
  expect(app.value("id:bot-worker-message")).toBe("worker draft");
});

import { expect, open, test } from "nsh/test";

const fixture = "./center.fixture.tsx";
const memory = "id:app-nav-plugin-memory";
for (const [platform, width, colorScheme] of [
  ["windows", 1202, "dark"],
  ["windows", 500, "light"],
  ["android", 390, "dark"],
  ["ios", 390, "light"],
] as const) {
  test(platform + width + " memory center · tabs, add, cancel, reopen and delete", async () => {
    const app = await open(fixture, {
      platform,
      width,
      height: 802,
      colorScheme,
      reducedMotion: true,
    });
    if (width < 900) await app.press("id:chat-open-drawer");
    await app.press(memory);
    await app.waitFor("text:用户画像");
    expect(app.layout("id:memory-add")?.clipped).toBe(false);
    for (const tab of ["activity", "context", "identity", "preference"])
      await app.press("id:memory-tab-" + tab);
    await app.press("id:memory-add");
    await app.waitFor("id:memory-editor");
    await app.press("text:取消");
    await app.press("id:memory-add");
    await app.type("id:memory-text", "中文回答");
    await app.press("id:memory-save");
    await app.waitFor("id:memory-open-new");
    await app.press("id:memory-open-new");
    await app.press("id:memory-delete");
    await app.press("id:memory-confirm");
    await app.waitFor("id:memory-open-new", { state: "gone" });
  });
}

test("context evidence, edit, rule approval and cancelled data actions", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1202,
    height: 960,
    reducedMotion: true,
  });
  await app.press(memory);
  await app.waitFor("text:用户画像");
  await app.press("id:memory-tab-context");
  await app.press("id:memory-open-c");
  await app.waitFor("text:档案 · 项目");
  await app.waitFor("text:验证入口");
  await app.press("id:memory-edit");
  await app.type("id:memory-questions", "何时上线");
  await app.press("id:memory-save");
  await app.press("id:memory-open-c");
  await app.waitFor("text:何时上线");
  await app.keyboard.press("escape");
  await app.press("id:memory-tab-rule");
  await app.press("text:待审核");
  await app.press("id:memory-open-e");
  await app.press("id:memory-accept");
  await app.waitFor("id:memory-open-e", { state: "gone" });
  await app.press("text:AI 学到的");
  await app.waitFor("text:已启用");
  await app.press("id:memory-analyze");
  await app.press("id:memory-data-confirm");
  await app.waitFor("text:分析中 · 1 / 2");
  await app.press("id:memory-data-confirm");
  await app.waitFor("text:已取消 · 1 / 2");
  await app.press("text:关闭");
  await app.press("id:app-nav-settings");
  await app.press("id:settings-nav-memory-learning");
  await app.press("id:memory-clear");
  await app.waitFor("id:memory-data");
  await app.press("text:取消");
  await app.press("id:memory-manage");
  await app.waitFor("text:用户画像");
});

test("Bot memory is immediately left of schedules and follows the selected Bot", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1202,
    height: 802,
    colorScheme: "dark",
    reducedMotion: true,
  });
  await app.press("id:mode-switch");
  await app.waitFor("id:bot-row-bot:a");
  await app.press("id:bot-row-bot:a");
  await app.waitFor("text:Hello Atlas");
  const icon = app.layout(memory)!;
  const clock = app.layout("id:app-nav-schedules")!;
  expect([icon.x + icon.width + 4, icon.y]).toEqual([clock.x, clock.y]);
  await app.press(memory);
  await app.waitFor("text:机器人 · Atlas");
  expect(app.shows("text:用户画像")).toBe(false);
  await app.press("id:app-nav-settings");
  await app.press("id:settings-nav-memory-learning");
  await app.waitFor("text:已归档");
  await app.waitFor("id:memory-settings-ds-bot");
  await app.press("id:memory-manage");
  await app.waitFor("text:机器人 · Atlas");
});

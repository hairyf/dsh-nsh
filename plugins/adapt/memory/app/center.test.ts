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
    await app.waitFor("text:全局记忆");
    await app.press("text:词云");
    await app.waitFor("id:memory-cloud-frame");
    await app.press("text:关系图");
    await app.press("id:memory-expand-profile");
    await app.press("id:memory-expand-profile");
    expect(app.layout("id:memory-add")?.clipped).toBe(false);
    for (const tab of ["activity", "context", "identity", "preference"])
      await app.press("id:memory-tab-" + tab);
    await app.press("id:memory-add");
    await app.waitFor("id:memory-editor");
    await app.press("text:取消");
    await app.press("id:memory-add");
    await app.type("id:memory-text", "中文回答");
    await app.press("id:memory-tag-add");
    await app.type("id:memory-tags", "交流，中文");
    await app.submit("id:memory-tags");
    await app.waitFor("id:memory-tag-remove-1");
    const bounds = (id: string) => {
      const { x, y, width, height } = app.layout("id:memory-" + id)!;
      return [x, y, width, height];
    };
    const add = bounds("tag-add");
    const tag = bounds("tag-remove-1");
    const body = bounds("text");
    await app.press("id:memory-tag-add");
    expect(bounds("tags")).toEqual(add);
    expect(bounds("tag-remove-1")).toEqual(tag);
    expect(bounds("text")).toEqual(body);
    await app.submit("id:memory-tags");
    expect(bounds("tag-add")).toEqual(add);
    await app.press("id:memory-tag-remove-0");
    await app.press("id:memory-save");
    await app.waitFor("id:memory-open-new");
    await app.waitFor("text:中文");
    await app.press("id:memory-open-new");
    await app.waitFor("id:memory-tag-remove-0");
    expect(app.shows("text:交流")).toBe(false);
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
  await app.waitFor("text:何时上线");
  await app.press("id:memory-group-active");
  await app.waitFor("id:memory-open-c", { state: "gone" });
  await app.press("text:进行中");
  await app.waitFor("id:memory-open-c");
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
  await app.press("id:memory-stop");
  await app.waitFor("text:已取消 · 1 / 2");
  await app.press("id:memory-retry");
  await app.waitFor("text:分析完成 · 2 / 2");
  await app.press("id:app-nav-settings");
  await app.press("id:settings-nav-memory-learning");
  await app.waitFor("id:memory-model");
  expect(app.shows("id:memory-embedding")).toBe(false);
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
  await app.waitFor("text:共享全局记忆");
  expect(app.shows("text:用户画像")).toBe(false);
  await app.press("id:app-nav-settings");
  await app.press("id:settings-nav-memory-learning");
  await app.waitFor("text:已归档");
  await app.waitFor("id:memory-settings-ds-bot");
  await app.press("id:memory-manage");
  await app.waitFor("text:机器人 · Atlas");
  await app.press("id:memory-analyze");
  await app.press("id:memory-data-confirm");
  await app.waitFor("text:分析中 · 1 / 2");
});

test("Supermesh scopes use the main agent sections and edit its own entries", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1202,
    height: 802,
    host: { params: { mesh: true } },
    reducedMotion: true,
  });
  await app.press(memory);
  await app.waitFor("text:用户画像");
  await app.press("id:memory-scope-trigger");
  await app.waitFor("text:Alpha");
  expect(app.shows("id:memory-scope-filter-supermesh")).toBe(false);
  await app.press("text:Alpha");
  await app.waitFor("id:memory-open-m");
  expect(app.shows("id:memory-analyze")).toBe(false);
  await app.press("id:memory-tab-decisions");
  await app.press("id:memory-add");
  await app.type("id:memory-text", "下周上线");
  await app.press("id:memory-save");
  await app.press("id:memory-open-m2");
  await app.press("id:memory-delete");
  await app.press("id:memory-confirm");
  await app.waitFor("id:memory-open-m2", { state: "gone" });
  await app.press("id:memory-tab-people");
  await app.waitFor("id:memory-open-m");
});

test("profile nodes, scope picker, sidebar separators and filter alignment", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1425,
    height: 798,
    reducedMotion: true,
  });
  await app.press(memory);
  await app.waitFor("id:memory-node-row-a");
  await app.press("text:词云");
  await app.waitFor("id:memory-cloud-frame");
  await app.press("id:memory-scope-trigger");
  await app.waitFor("id:memory-cloud-frame", { state: "gone" });
  await app.press("id:conversation-choice-dialog >> text:全局记忆");
  await app.waitFor("id:memory-cloud-frame");
  await app.press("id:memory-expand-cloud");
  await app.press("id:memory-expand-cloud");
  await app.press("text:关系图");
  const node = "id:memory-node-row-a";
  const origin = app.layout(node)!;
  await app.drag(node, { x: -72, y: 32 });
  expect(Math.abs(app.layout(node)!.x - origin.x + 72) < 3).toBe(true);
  await app.press(node);
  await app.waitFor("id:memory-text");
  await app.press("text:取消");
  for (const id of ["overview", "preference", "activity"])
    expect(app.layout("id:memory-divider-" + id)?.height).toBe(1);
  await app.press("id:desktop-fold");
  await app.waitFor("id:memory-tab-identity-label", { state: "gone" });
  expect(app.shows("id:memory-scope-trigger")).toBe(true);
  const divider = app.layout("id:memory-divider-activity")!;
  expect(divider.width > 0 && divider.width < 42).toBe(true);
  await app.press("id:desktop-fold");
  await app.waitFor("id:memory-tab-identity-label");
  for (const tab of ["identity", "activity", "rule"]) {
    await app.press("id:memory-tab-" + tab);
    const search = app.layout("id:memory-search-field")!;
    const filter = app.layout("id:memory-filters")!;
    expect(search.y + search.height / 2).toBe(filter.y + filter.height / 2);
  }
  await app.press("text:AI 学到的");
  await app.press("id:memory-add");
  await app.type("id:memory-text", "修改前检查现有测试");
  await app.press("id:memory-save");
  await app.waitFor("id:memory-open-new");
  await app.press("id:memory-scope-trigger");
  await app.waitFor("id:memory-scope-filter-workspace");
  await app.press("id:memory-scope-filter-bot");
  await app.waitFor("text:Atlas");
  expect(app.shows("text:默认工作区")).toBe(false);
  await app.type("label:输入关键词筛选", "Atlas");
  await app.press("text:Atlas");
  await app.waitFor("text:机器人 · Atlas");
});

test("long context, inline fields, history and stable pending deletion", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1202,
    height: 802,
    reducedMotion: true,
    host: { params: { delayDelete: true } },
  });
  await app.press(memory);
  await app.waitFor("text:用户画像");
  await app.press("id:memory-tab-context");
  await app.press("id:memory-open-long");
  await app.press("text:展开全文");
  await app.press("text:收起");
  await app.press("id:memory-edit");
  for (const id of ["title", "tag-add", "text", "next", "questions"])
    expect(app.shows("id:memory-" + id)).toBe(true);
  await app.press("id:memory-history-toggle");
  expect(app.shows("text:v1")).toBe(false);
  await app.press("id:memory-restore-1");
  await app.press("id:memory-confirm");
  await app.waitFor("text:周末去汕头看骑楼");
  await app.press("id:memory-edit");
  await app.press("id:memory-delete");
  const width = app.layout("id:memory-confirm")!.width;
  await app.press("id:memory-confirm");
  expect(app.layout("id:memory-confirm")?.width).toBe(width);
  expect(app.shows("text:确认删除")).toBe(true);
  await app.waitFor("id:memory-open-long", { state: "gone" });
});

test("profile motion, drag and release", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1425,
    height: 798,
    colorScheme: "dark",
    reducedMotion: false,
  });
  await app.press(memory);
  const node = "id:memory-node-row-a";
  await app.waitFor(node);
  const before = app.layout(node)!;
  await app.wait(1250);
  const drift = app.layout(node)!;
  const distance = Math.hypot(drift.x - before.x, drift.y - before.y);
  expect(distance > 0 && distance < 60).toBe(true);
  await app.dragAndHold(node, { x: -80, y: 40 });
  await app.wait(150);
  const held = app.layout(node)!;
  expect(Math.abs(held.x - drift.x + 80) < 10).toBe(true);
  await app.drop();
  await app.wait(500);
  const after = app.layout(node)!;
  expect(Math.hypot(after.x - held.x, after.y - held.y) > 2).toBe(true);
});

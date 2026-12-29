import { expect, open, test } from "nsh/test";

const fixture = "./workspace-sidebar.fixture.tsx";
const ordinary = "role:treeitem[普通项目]";
const agent = "role:treeitem[代理工作区]";
const initial = "role:treeitem[默认工作区]";
const english = "role:treeitem[Default workspace]";

for (const [platform, width, height, colorScheme] of [
  ["windows", 750, 740, "light"],
  ["windows", 248, 740, "dark"],
  ["android", 320, 700, "dark"],
  ["ios", 390, 844, "light"],
] as const) {
  test(`recent workspace visibility and search on ${platform} ${width}`, async () => {
    const app = await open(fixture, { platform, width, height, colorScheme, reducedMotion: true });
    const recent = "id:recent-actions";
    const session = "text:最近会话";
    const others = "text:隐藏其他工作区";
    const defaults = "text:隐藏默认工作区";
    const header = "role:treeitem[最近活动]";
    await app.waitFor(header);
    expect(app.shows(ordinary)).toBe(false);
    expect(app.shows(recent)).toBe(false);
    const create = app.layout("id:new-chat-btn")!;
    async function openMenu() {
      if (platform === "windows") {
        await app.hover(header);
        await app.waitFor(recent);
        expect(app.layout(recent)!.x).toBeLessThan(create.x);
        expect(app.layout("id:new-chat-btn")).toEqual(create);
        await app.press(recent);
      } else {
        await app.longPress(header);
      }
      await app.waitFor(defaults);
    }
    if (platform === "windows") {
      await app.rightClick(header);
      await app.waitFor(others);
      await app.keyboard.press("escape");
    }
    await openMenu();
    expect(app.layout(others)!.y).toBeLessThan(app.layout(defaults)!.y);
    await app.press(others);
    await app.waitFor(ordinary);
    await openMenu();
    await app.press(defaults);
    await app.waitFor(initial, { state: "gone" });
    expect(app.shows(agent)).toBe(false);
    expect(app.shows(ordinary)).toBe(true);
    expect(app.shows(session)).toBe(true);
    await openMenu();
    await app.press(others);
    await app.waitFor(ordinary, { state: "gone" });
    expect(app.shows(session)).toBe(true);
    const saved = JSON.parse(app.storage()["sidebar.view.v1:sidebar-test"]!);
    expect(saved.hideOtherWorkspaces && saved.hideDefaultWorkspace).toBe(true);
    await app.press("id:app-search-toggle");
    await app.type("id:app-session-search", "default-workspace");
    await app.waitFor(session);
    await app.press("id:app-search-close");
    await openMenu();
    await app.press(others);
    await app.waitFor(ordinary);
    expect(app.shows(initial)).toBe(false);
    await openMenu();
    await app.press(defaults);
    await app.waitFor(initial);
    expect(app.shows(agent)).toBe(true);
    const restored = await open(fixture, { platform, width, height, colorScheme, reducedMotion: true, storage: app.storage() });
    await restored.waitFor(ordinary);
  });
}

test("classic sidebar: both registered workspaces start pinned; unpin survives language changes", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 750,
    height: 740,
    colorScheme: "light",
    reducedMotion: true,
    storage: { "sidebar.view.v1:sidebar-test": JSON.stringify({ pinned: [], order: [], hideOtherWorkspaces: false }) },
  });
  await app.waitFor(initial);
  const center = (selector: string) => {
    const { x, width } = app.layout(selector)!;
    return x + width / 2;
  };
  const actionX = center("id:new-chat-btn");
  const pinX = center("id:workspace-pin-project-2");
  expect(Math.abs(center("id:workspace-pin-project-1") - actionX)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(pinX - actionX)).toBeLessThanOrEqual(0.5);
  expect(app.shows("text:default-workspace")).toBe(false);
  const above = (a: string, b: string) => app.layout(a)!.y < app.layout(b)!.y;
  expect(above(initial, ordinary)).toBe(true);
  expect(above(agent, ordinary)).toBe(true);
  await app.hover("role:treeitem[最近活动]");
  await app.waitFor("id:recent-actions");
  const recentActionX = center("id:recent-actions");
  await app.hover(initial);
  await app.waitFor("label:分组操作");
  expect(app.shows("id:recent-actions")).toBe(false);
  expect(app.shows("id:workspace-pin-project-1")).toBe(false);
  expect(center("label:分组操作")).toBeLessThan(actionX);
  expect(center("label:分组操作")).toBe(recentActionX);
  expect(center("id:workspace-new-chat-project-1")).toBe(actionX);
  await app.hover("id:new-chat-btn");
  await app.waitFor("id:workspace-pin-project-1");
  expect(Math.abs(center("id:workspace-pin-project-1") - actionX)).toBeLessThanOrEqual(0.5);
  await app.rightClick(initial);
  await app.press("text:取消置顶");
  await app.waitUntil(() => above(ordinary, initial));
  await app.press("id:fixture-language");
  await app.waitFor(english);
  expect(above(ordinary, english)).toBe(true);
  expect(above(agent, ordinary)).toBe(true);
  await app.rightClick(english);
  await app.press("text:Pin");
  await app.waitUntil(() => above(english, ordinary));
});

test("dark narrow sidebar: a long title leaves room for the pin and hover actions", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 248,
    height: 740,
    colorScheme: "dark",
    reducedMotion: true,
    storage: {
      "sidebar.view.v1:sidebar-test": JSON.stringify({
        manual: false,
        archived: false,
        pinned: ["project-3"],
        hideOtherWorkspaces: false,
        order: [],
      }),
    },
  });
  const pin = "id:workspace-pin-project-3";
  const title = "text:这是一个为了检查超长工作区标题是否影响右侧图标对齐的项目";
  await app.waitFor(pin);
  const action = app.layout("id:new-chat-btn")!;
  const marker = app.layout(pin)!;
  const list = app.layout("id:workspace-tree")!;
  expect(marker.x + marker.width <= list.x + list.width).toBe(true);
  expect(marker.y >= list.y && marker.y + marker.height <= list.y + list.height).toBe(true);
  expect(Math.abs(marker.x + marker.width / 2 - action.x - action.width / 2)).toBeLessThanOrEqual(
    0.5,
  );
  const text = app.layout(title)!;
  expect(text.x + text.width <= marker.x).toBe(true);
  await app.hover(title);
  await app.waitFor("label:分组操作");
  const more = app.layout("label:分组操作")!;
  expect(more.x + more.width).toBeLessThanOrEqual(action.x);
  expect(app.layout("id:workspace-new-chat-project-3")!.x).toBe(action.x);
  await app.press("label:分组操作");
  await app.press("text:取消置顶");
  await app.hover("id:new-chat-btn");
  expect(app.shows(pin)).toBe(false);
});

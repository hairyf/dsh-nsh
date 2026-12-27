import { expect, open, test } from "nsh/test";

const fixture = "./workspace-sidebar.fixture.tsx";
const ordinary = "role:treeitem[普通项目]";
const agent = "role:treeitem[代理工作区]";
const initial = "role:treeitem[默认工作区]";
const english = "role:treeitem[Default workspace]";

test("classic sidebar: both registered workspaces start pinned; unpin survives language changes", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 750,
    height: 740,
    colorScheme: "light",
    reducedMotion: true,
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
  await app.hover(initial);
  await app.waitFor("label:分组操作");
  expect(app.shows("id:workspace-pin-project-1")).toBe(false);
  expect(Math.abs(center("label:分组操作") - actionX)).toBeLessThanOrEqual(0.5);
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
  expect(Math.abs(more.x + more.width / 2 - action.x - action.width / 2)).toBeLessThanOrEqual(0.5);
  await app.press("label:分组操作");
  await app.press("text:取消置顶");
  await app.hover("id:new-chat-btn");
  expect(app.shows(pin)).toBe(false);
});

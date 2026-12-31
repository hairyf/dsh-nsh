import { expect, open, test } from "nsh/test";

const fixture = "./workspace-sidebar.fixture.tsx";
const ordinary = "role:treeitem[普通项目]";
const agent = "role:treeitem[代理工作区]";
const initial = "role:treeitem[默认工作区]";

test("classic sidebar: restored opt-out stays unpinned and agent can be unpinned independently", async () => {
  const key = "sidebar.view.v1:sidebar-test";
  const storage = {
    [key]: JSON.stringify({
      manual: false,
      archived: false,
      pinned: [],
      order: [],
      unpinned: ["project-1"],
      hideOtherWorkspaces: false,
    }),
  };
  const app = await open(fixture, {
    platform: "android",
    width: 320,
    height: 700,
    colorScheme: "dark",
    reducedMotion: true,
    storage,
  });
  await app.waitFor(initial);
  const center = (selector: string) => {
    const { x, width } = app.layout(selector)!;
    return x + width / 2;
  };
  const actionX = center("id:new-chat-btn");
  const pinX = center("id:workspace-pin-project-2");
  expect(app.layout("id:workspace-pin-project-2")!.clipped).toBe(false);
  expect(Math.abs(pinX - actionX)).toBeLessThanOrEqual(0.5);
  await app.waitUntil(() => app.layout(ordinary)!.y < app.layout(initial)!.y);
  expect(app.layout(agent)!.y < app.layout(ordinary)!.y).toBe(true);
  await app.longPress(agent);
  await app.press("text:取消置顶");
  await app.waitUntil(() => app.layout(initial)!.y < app.layout(agent)!.y);
  expect(JSON.parse(app.storage()[key]!).unpinned).toEqual(["project-1", "project-2"]);
});

test("light touch sidebar: the passive pin does not block row expansion or collapse", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 390,
    height: 844,
    colorScheme: "light",
    reducedMotion: true,
    storage: { "sidebar.view.v1:sidebar-test": JSON.stringify({ pinned: [], order: [], hideOtherWorkspaces: false }) },
  });
  await app.waitFor(initial);
  const action = app.layout("id:new-chat-btn")!;
  const pin = app.layout("id:workspace-pin-project-1")!;
  expect(Math.abs(pin.x + pin.width / 2 - action.x - action.width / 2)).toBeLessThanOrEqual(0.5);
  const row = app.layout(initial)!;
  const position = { x: pin.x + pin.width / 2 - row.x, y: pin.y + pin.height / 2 - row.y };
  await app.press(initial, { position });
  expect(app.accessibility(initial)?.expanded).toBe(true);
  await app.press(initial, { position });
  expect(app.accessibility(initial)?.expanded).toBe(false);
});

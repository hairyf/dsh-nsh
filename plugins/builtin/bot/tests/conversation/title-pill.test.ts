import { expect, open, test, type LayoutTreeNode } from "nsh/test";

// Zero-width views are absent from visible selectors but remain in layoutTree.
function tailWidth(nodes: LayoutTreeNode[]): number | undefined {
  for (const node of nodes) {
    if (node.testID === "bot-title-tail") return node.frame.width;
    const width = tailWidth(node.children);
    if (width !== undefined) return width;
  }
}

const fixture = "../fixtures/visual.fixture.tsx";
const desktop = { platform: "windows", width: 1400, height: 880 } as const;
const pill = "id:bot-details",
  tail = "id:bot-title-tail",
  away = "id:bot-input";

test("会话胶囊：快速反向后宽度收敛，详情开启时移出仍保留箭头", async () => {
  // Freeze the frame clock between actions: a real-time hover can finish the
  // entire spring before the test regains control on a busy headless runner.
  const app = await open(fixture, {
    ...desktop,
    reducedMotion: false,
    clock: {},
    // The manual clock freezes performance.now() within avatar rig-building slices.
    host: { params: { staticAvatars: true } },
  });
  const clock = app.clock!;
  await app.waitFor(away);
  await app.hover(away);
  const rest = app.layout(pill)!;
  expect(rest.height).toBe(40);
  expect(tailWidth(app.layoutTree())).toBe(0);
  clock.pause();
  await app.hover(pill);
  await clock.runFor(90);
  const moving = app.layout(pill)!;
  const entering = tailWidth(app.layoutTree())!;
  await app.hover(away);
  await clock.runFor(48);
  const reversing = app.layout(pill)!;
  const leaving = tailWidth(app.layoutTree())!;
  await app.hover(pill);
  await clock.runFor(500);
  const end = app.layout(pill)!;
  clock.resume();
  if (!(
    moving.width > reversing.width &&
    reversing.width > rest.width &&
    moving.width < end.width &&
    entering < 18 &&
    entering > leaving &&
    leaving > 0 &&
    Math.abs(end.width - rest.width - 26) <= 1 &&
    Math.abs(end.x - rest.x + 13) <= 1
  )) {
    throw new Error(
      `Pill reversal: ${JSON.stringify({ rest, moving, reversing, end, entering, leaving })}`,
    );
  }
  expect(app.viewStyle(tail)?.opacity).toBe(1);
  expect(app.layout(tail)?.width).toBe(18);
  await app.press(pill);
  await app.waitFor("id:bot-detail-pane");
  await app.hover(away);
  expect(app.accessibility(pill)?.expanded).toBe(true);
  expect(app.viewStyle(tail)?.opacity).toBe(1);
  await app.press("id:bot-close-details");
  await app.hover(away);
  await clock.runFor(500);
  expect(tailWidth(app.layoutTree())).toBe(0);
  expect(app.layout(pill)?.width).toBe(rest.width);
});

test("窄窗减少动效：群搜索独立于居中的会话按钮，键盘焦点和悬停即时切换", async () => {
  const app = await open(fixture, { ...desktop, width: 580, reducedMotion: true });
  await app.waitFor("id:bot-row-room:tauri");
  await app.press("id:bot-row-room:tauri");
  await app.waitFor(away);
  const search = "id:bot-group-search";
  await app.hover(away);
  const rest = app.layout(pill)!;
  const header = app.layout("id:bot-conversation-header")!;
  expect(Math.abs(rest.x + rest.width / 2 - header.x - header.width / 2) <= 1).toBe(true);
  await app.hover(pill);
  expect(app.layout(tail)?.width).toBe(18);
  await app.hover(search);
  expect(app.layout(pill)?.width).toBe(rest.width);
  await app.hover(away);
  for (let i = 0; i < 40 && app.viewStyle(tail)?.opacity !== 1; i++) {
    await app.keyboard.press("tab");
  }
  expect(app.layout(tail)?.width).toBe(18);
  await app.keyboard.press("tab");
  expect(tailWidth(app.layoutTree())).toBe(0);
  await app.press(search);
  await app.waitFor("id:bot-group-query");
  expect(app.shows("id:bot-detail-pane")).toBe(false);
});

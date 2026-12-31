import { expect, open, test, type LayoutFrame, type LayoutTreeNode } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;
function verify(app: App, width: number) {
  const frames = new Map<string, LayoutFrame>();
  function collect(node: LayoutTreeNode) {
    if (node.testID) frames.set(node.testID, node.frame);
    node.children.forEach(collect);
  }
  app.layoutTree().forEach(collect);
  const frame = (id: string) => {
    const rect = frames.get(`sm-${id}`);
    if (!rect) throw new Error(`Missing ${id} at ${width}`);
    return rect;
  };
  expect(frame("overview").width).toBe(width);
  for (const name of ["activity", "task"]) {
    expect(frame(name).y === frame("channel").y).toBe(width >= 800);
    expect(Math.abs(frame(name).width - (width >= 800 ? (width - 32) / 3 : width)) < 2).toBe(true);
  }
  expect(frame("asks").y === frame("results").y).toBe(width >= 920);
  for (const [a, b] of [["legend", "ring"], ["stats", "curve"]]) {
    expect(frame(a).x + frame(a).width < frame(b).x).toBe(true);
    expect(frame(b).width > 0).toBe(true);
  }
  for (const name of ["github", "gitlab"]) expect(frame(`channel-${name}`).width >= 34).toBe(true);
}

for (const colorScheme of ["dark", "light"] as const) {
  test(`Overview: sidebar reflows both grids in place (${colorScheme})`, async () => {
    const app = await open("./overview.fixture.tsx", { platform: "windows", width: 958, height: 803, colorScheme, reducedMotion: true });
    await app.waitFor("text:999");
    verify(app, 596);
    await app.press("text:Sidebar");
    verify(app, 886);
    await app.press("text:English");
    await app.waitFor("text:In progress");
    verify(app, 886);
    await app.press("text:Sidebar");
    verify(app, 596);
    await app.press("text:Empty");
    await app.waitFor("text:0");
    expect(app.shows("text:GitHub")).toBe(false);
  });
}
for (const width of [288, 799, 800, 919, 920, 1200]) {
  test(`Overview: ${width} content points`, async () => {
    const app = await open("./overview.fixture.tsx", { platform: width === 288 ? "android" : "windows", width: width + 72, height: 980, reducedMotion: true });
    await app.press("text:Sidebar");
    await app.press("text:English");
    await app.waitFor("text:999");
    verify(app, width);
  });
}

test("Supermesh: cancel, reopen and resume global processing", async () => {
  const app = await open("./overview.fixture.tsx", {
    platform: "windows",
    width: 958,
    height: 803,
    reducedMotion: true,
  });
  await app.waitFor("text:处理中");
  await app.press("id:sm-processing");
  await app.waitFor("text:暂停全局处理");
  await app.press("text:取消");
  await app.press("id:sm-processing");
  await app.waitFor("text:暂停全局处理");
  await app.press("id:sm-confirm-action");
  await app.waitFor("text:已暂停处理");
  await app.press("id:sm-processing");
  await app.waitFor("text:恢复全局处理");
  await app.press("id:sm-confirm-action");
  await app.waitFor("text:处理中");
});

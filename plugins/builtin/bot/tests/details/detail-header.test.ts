import { expect, open, test, type App } from "nsh/test";

const pane = "id:bot-detail-pane", close = "id:bot-close-details", add = "id:bot-detail-add";
const original = "id:bot-side-tab-side-chief", remove = "id:bot-side-close-side-chief";

async function details(
  platform: "windows" | "android" | "ios",
  width: number,
  colorScheme: "light" | "dark",
) {
  const app = await open("../fixtures/visual.fixture.tsx", {
    platform,
    width,
    height: 900,
    colorScheme,
    reducedMotion: true,
  });
  if (width < 640) {
    await app.waitFor("id:bot-main");
    await app.press("id:bot-main");
  }
  await app.waitFor("text:请核对消息来源和侧边栏设置。");
  await app.press("id:bot-details");
  await app.waitFor(original);
  return app;
}

function checkHeader(app: App, hasAdd = true) {
  expect(app.count(close)).toBe(1);
  const panel = app.layout(pane)!, button = app.layout(close)!;
  expect(button.clipped).toBe(false);
  const minimize = app.layout("id:window-minimize");
  if (minimize) {
    expect(button.x + button.width + 6).toBe(minimize.x);
    expect(button.y).toBe(minimize.y);
  } else expect(Math.abs(panel.x + panel.width - button.x - button.width - 12) <= 1).toBe(true);
  expect(app.shows(add)).toBe(hasAdd);
  if (hasAdd) {
    const plus = app.layout(add)!;
    expect(plus.clipped).toBe(false);
    expect(plus.x + plus.width <= button.x).toBe(true);
    expect(Math.abs(plus.y + plus.height / 2 - button.y - button.height / 2) <= 1).toBe(true);
  }
}

test("详情：打开、拖动和缩窄时消息和输入框都留在分隔线左侧", async () => {
  const app = await open("../fixtures/visual.fixture.tsx", {
    platform: "windows", width: 1140, height: 805, colorScheme: "dark", reducedMotion: false,
    clock: {}, host: { params: { staticAvatars: true } },
  });
  const prompt = "text:请核对消息来源和侧边栏设置。";
  const input = "id:bot-input", surface = "id:bot-composer-surface";
  const handle = "label:调整详情栏宽度";
  await app.waitFor(prompt);
  await app.type(input, "保留草稿");
  const originalWidth = app.layout(surface)!.width;
  function checkChat() {
    const grip = app.layout(handle)!;
    const divider = grip.x + grip.width / 2;
    expect(Math.abs(app.layout(pane)!.x - divider)).toBeLessThan(3);
    for (const [selector, gap] of [[prompt, 16], [surface, 24], ["id:bot-send", 24]] as const) {
      const item = app.layout(selector)!;
      expect(item.clipped).toBe(false);
      expect(item.x + item.width + gap).toBeLessThanOrEqual(divider + 1);
    }
    expect(app.value(input)).toBe("保留草稿");
  }
  const clock = app.clock!;
  clock.pause();
  await app.press("id:bot-details");
  await clock.runFor(90);
  checkChat();
  await clock.runFor(300);
  checkChat();
  clock.resume();
  const initialWidth = app.layout(pane)!.width;
  await app.drag(handle, { x: -190, y: 0 });
  checkChat();
  const resizedWidth = app.layout(pane)!.width;
  expect(resizedWidth).toBeGreaterThan(initialWidth);
  await app.setViewport(930, 805);
  checkChat();
  await app.setViewport(1140, 805);
  await app.press(close);
  await app.waitFor(pane, { state: "gone" });
  expect(app.layout(surface)!.width).toBe(originalWidth);
  await app.press("id:bot-details");
  await app.waitFor(pane);
  expect(app.layout(pane)!.width).toBe(resizedWidth);
  checkChat();
});

test("详情：有无侧聊、设置页、长标题和拖宽后都保留同一关闭边距", async () => {
  const app = await details("windows", 1680, "light");
  const width = app.layout(pane)!.width;
  checkHeader(app);
  await app.press("id:bot-edit-settings");
  await app.waitFor("id:bot-detail-back");
  checkHeader(app);
  await app.press("id:bot-detail-back");
  await app.press(add);
  await app.press("id:bot-side-new");
  const fresh = "id:bot-side-tab-side-8";
  await app.waitFor("id:bot-side-input");
  const long = "请帮我核对近期所有项目的进度和待完成事项并逐个整理进今天的报告";
  await app.type("id:bot-side-input", long);
  await app.press("id:bot-side-send");
  await app.waitFor("text:已核对：" + long);
  checkHeader(app);
  await app.drag("label:调整详情栏宽度", { x: -190, y: 0 });
  expect(app.layout(pane)!.width > width).toBe(true);
  checkHeader(app);
  await app.hover(fresh);
  await app.hover("id:bot-side-close-side-8");
  checkHeader(app);
  await app.press("id:bot-side-close-side-8");
  await app.waitFor(fresh, { state: "gone" });
  await app.hover(original);
  await app.press(remove);
  await app.waitFor(original, { state: "gone" });
  checkHeader(app);
  await app.press("id:bot-edit-settings");
  await app.waitFor("id:bot-detail-back");
  checkHeader(app, false);
  await app.press(close);
  await app.waitFor(pane, { state: "gone" });
});

for (const width of [1680, 580]) {
  test(`详情 Windows ${width}：选中不常驻小叉，悬停含子按钮，关闭详情不删标签`, async () => {
    const app = await details("windows", width, "dark");
    await app.press(original);
    await app.waitFor("id:bot-side-input");
    await app.hover(add);
    expect(app.accessibility(original)?.selected).toBe(true);
    expect(app.shows(remove)).toBe(false);
    const bounds = app.layout(original);
    await app.hover(original);
    await app.hover(remove);
    expect(app.shows(remove)).toBe(true);
    expect(app.layout(original)).toEqual(bounds);
    checkHeader(app);
    await app.hover(close);
    expect(app.shows(remove)).toBe(false);
    expect(app.layout(original)).toEqual(bounds);
    await app.press(close);
    await app.waitFor(pane, { state: "gone" });
    await app.press("id:bot-details");
    await app.waitFor(original);
    checkHeader(app);
    await app.hover(original);
    await app.press(remove);
    await app.waitFor(original, { state: "gone" });
    checkHeader(app);
  });
}

for (const platform of ["android", "ios"] as const) {
  test(`详情 ${platform}：无悬停时仍能删除已选侧聊或单独关闭详情`, async () => {
    const app = await details(platform, 390, "light");
    checkHeader(app);
    expect(app.shows(remove)).toBe(false);
    await app.press(original);
    await app.waitFor(remove);
    checkHeader(app);
    await app.press(remove);
    await app.waitFor(original, { state: "gone" });
    checkHeader(app);
    await app.press(close);
    await app.waitFor(pane, { state: "gone" });
  });
}

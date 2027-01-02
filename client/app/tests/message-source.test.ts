import { expect, open, test } from "nsh/test";

for (const [platform, width, colorScheme] of [
  ["windows", 1200, "light"],
  ["windows", 480, "dark"],
  ["android", 390, "dark"],
  ["ios", 390, "light"],
] as const) {
  test(`sending and delivered bubbles stay aligned on ${platform} at ${width}`, async () => {
    const app = await open("./reasoning.fixture.tsx", {
      platform,
      width,
      height: 800,
      colorScheme,
      reducedMotion: true,
    });
    await app.waitFor("id:app-msg-msg-32");
    expect(app.shows("text:已完成，用时 1 秒")).toBe(true);
    await app.keyboard.press("mod+shift+5");
    await app.waitFor("text:发送中…");
    const bubble = app.layout("text:继续")!;
    const previous = app.layout("id:app-msg-msg-32")!;
    await app.keyboard.press("mod+shift+6");
    await app.waitFor("id:app-msg-msg-41");
    expect(app.layout("text:继续")).toEqual(bubble);
    expect(app.layout("id:app-msg-msg-32")).toEqual(previous);
    await app.press("text:继续");
    const copy = "id:app-msg-msg-41 >> label:复制";
    if (platform === "windows") await app.hover(copy);
    expect(app.layout("text:继续")).toEqual(bubble);
    const size = platform === "windows" ? 24 : 38;
    for (const id of [
      copy,
      "id:app-msg-msg-41 >> label:更多操作",
      "id:app-msg-msg-32 >> label:分享回复",
    ]) {
      expect(app.layout(id)!.width).toBe(size);
      expect(app.layout(id)!.height).toBe(size);
    }
    await app.press(copy);
    expect(app.clipboard()).toBe("继续");
  });
}

test("classic: the last turn owns a single clock while thinking, writing and running tools", async () => {
  const app = await open("./reasoning.fixture.tsx", {
    platform: "windows",
    width: 500,
    height: 844,
    clock: {},
  });
  const clock = app.clock!;
  clock.pause();
  await app.keyboard.press("mod+shift+7");
  expect(app.shows("text:正在检查剩余的内容。")).toBe(true);
  expect(app.shows("id:chat-loading >> text:7 秒")).toBe(true);
  await app.setLifecycle("inactive");
  await clock.runFor(2200);
  expect(app.shows("id:chat-loading >> text:9 秒")).toBe(true);
  await app.setLifecycle("active");
  await app.press("id:chat-thought-summary");
  expect(app.shows("text:先核对示例。")).toBe(true);
  await app.keyboard.press("mod+shift+8");
  await clock.runFor(80);
  expect(app.shows("text:已核对示例，正在整理剩余内容。")).toBe(true);
  expect(app.count("id:chat-loading")).toBe(1);
  await app.keyboard.press("mod+shift+9");
  await clock.runFor(80);
  expect(app.count("id:chat-loading")).toBe(0);
  await app.keyboard.press("mod+shift+0");
  expect(app.count("id:chat-loading")).toBe(1);
});

test("classic: scrolling to either edge keeps the first and last messages clear of the composer", async () => {
  const app = await open("./reasoning.fixture.tsx", {
    platform: "windows", width: 580, height: 430, reducedMotion: true, colorScheme: "light",
  });
  const list = "id:app-message-list";
  const input = "id:app-composer-input";
  await app.waitFor("id:app-msg-msg-32");
  const bounds = app.layout(list)!;
  const composer = app.layout(input)!;
  await app.scroll(list, -3000);
  await app.waitFor("id:app-jump-latest");
  expect(app.layout("id:app-msg-msg-11")!.y).toBeGreaterThanOrEqual(bounds.y + 12);
  await app.press("id:app-jump-latest >> role:button");
  await app.waitUntil(() => !app.shows("id:app-jump-latest"));
  const last = app.layout("id:app-msg-msg-32")!;
  expect(last.y + last.height).toBeLessThanOrEqual(bounds.y + bounds.height);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(composer.y);
  expect(app.layout(input)).toEqual(composer);
});

for (const [platform, width, colorScheme] of [
  ["windows", 1200, "light"], ["windows", 480, "dark"], ["android", 390, "dark"],
] as const) {
  test(`independent message rows: layout, updates and fallback (${platform} ${width})`, async () => {
    const app = await open("./message-source.fixture.tsx", { platform, width, height: 720, colorScheme, reducedMotion: true });
    await app.waitFor("text:custom-original");
    const list = app.layout("id:app-message-list")!;
    const row = app.layout("id:custom")!;
    expect(row.width).toBe(list.width);
    expect(row.y - list.y).toBe(12);
    expect(app.shows("text:speaker-first")).toBe(false);
    expect(app.shows("text:extra-first")).toBe(false);
    expect(app.shows("id:app-msg-original")).toBe(false);
    expect(app.shows("id:app-msg-standard")).toBe(true);
    expect(app.shows("text:speaker-second")).toBe(true);
    expect(app.shows("text:extra-second")).toBe(true);
    expect(app.shows("text:notice-third")).toBe(true);
    await app.press("id:advance");
    await app.waitFor("text:custom-updated");
    await app.press("id:advance");
    await app.waitFor("text:notice-first");
    expect(app.shows("id:custom")).toBe(false);
    expect(app.shows("text:speaker-first")).toBe(true);
    expect(app.shows("text:extra-first")).toBe(true);
  });
}

test("independent rows: reveal a recycled row and jump back to the latest notice", async () => {
  const app = await open("./message-source.fixture.tsx", { platform: "windows", width: 600, height: 480, reducedMotion: true });
  await app.waitFor("id:custom");
  await app.press("id:append");
  await app.waitFor("text:notice-later-39");
  expect(app.shows("id:custom")).toBe(false);
  await app.press("id:reveal");
  await app.waitFor("text:custom-original");
  await app.waitFor("id:app-jump-latest");
  await app.press("id:app-jump-latest >> role:button");
  await app.waitFor("text:notice-later-39");
});

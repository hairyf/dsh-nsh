import { expect, open, test } from "nsh/test";

const fixture = "./detail-panel.fixture.tsx";
const phone = { platform: "android", width: 390, height: 844, reducedMotion: true } as const;
const title = "id:chat-title-pill",
  workspace = "id:session-detail",
  close = "id:workspace-close";
const add = "id:workspace-new-tab",
  launcher = "id:workspace-launcher";

test("mobile details: full width, one safe area and no second header on rotation", async () => {
  const app = await open(fixture, {
    ...phone,
    platform: "ios",
    colorScheme: "dark",
    safeArea: { top: 47, bottom: 34, left: 13, right: 9 },
  });
  await app.waitFor(title);
  await app.press(title);
  await app.waitFor(launcher);
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [1024, 768],
    [320, 640],
  ]) {
    await app.setViewport(width, height);
    expect(app.count(workspace)).toBe(1);
    const pane = app.layout(workspace)!;
    expect([pane.x, pane.y, pane.width, pane.height]).toEqual([13, 47, width - 22, height - 81]);
    const key = app.layout(close)!;
    expect(key.y >= 47 && key.y + key.height <= 95 && key.x + key.width <= width - 9).toBe(true);
    expect(app.shows("id:session-detail-panel")).toBe(false);
    expect(app.shows("id:detail-terminal")).toBe(false);
    expect(app.shows("id:detail-tab-trajectory")).toBe(false);
    expect(app.texts(workspace).includes("Panel motion")).toBe(false);
  }
  await app.press(close);
  await app.waitFor(title);
});

test("mobile details: normal motion opens and closes the workspace without losing its selected tab", async () => {
  const app = await open(fixture, { ...phone, reducedMotion: false, clock: {} });
  await app.waitFor(title);
  await app.press(title);
  await app.waitFor(launcher);
  await app.press("text:Review");
  await app.waitFor("id:review-pane");
  await app.setViewport(900, 600);
  expect(app.layout(workspace)?.width).toBe(900);
  expect(app.accessibility("id:detail-tab-changes")?.selected).toBe(true);
  await app.press(close);
  await app.waitFor(workspace, { state: "gone" });
  await app.press(title);
  await app.waitFor("id:review-pane");
  expect(app.count(workspace)).toBe(1);
});

test("mobile details: desktop launcher, tabs, empty states and draft survive Back", async () => {
  const app = await open(fixture, phone);
  const input = "id:app-composer-input";
  await app.waitFor(input);
  await app.type(input, "unsent");
  await app.press(title);
  await app.waitFor(launcher);
  await app.press("text:Review");
  await app.waitFor("id:review-pane");
  await app.waitFor("id:review-pane >> text:greeting.txt");
  await app.press(add);
  await app.press("text:Files");
  await app.waitFor("id:detail-tab-files");
  await app.waitFor("id:detail-files >> text:greeting.txt");
  await app.press("id:detail-files >> text:greeting.txt");
  await app.waitFor("id:detail-files >> label:greeting.txt");
  await app.press(add);
  await app.press("text:Browser");
  await app.waitFor("label:Search or enter URL");
  await app.press("label:Downloads");
  await app.waitFor("text:No downloads yet");
  for (const [name, section, content] of [
    ["Trace", "trajectory", "No turns yet"],
    ["Progress", "progress", "No goal or to-dos yet"],
    ["Context", "context", "This chat"],
  ]) {
    await app.press(add);
    await app.press("label:More");
    await app.press("text:" + name);
    await app.waitFor("text:" + content);
    expect(app.accessibility("id:detail-tab-" + section)?.selected).toBe(true);
  }
  await app.back();
  await app.waitFor(title);
  expect(app.value(input)).toBe("unsent");
  await app.press(title);
  await app.waitFor("text:This chat");
  await app.press("id:detail-close-context");
  await app.waitFor("text:No goal or to-dos yet");
  await app.press(close);
  await app.waitFor(title);
});

test("mobile details: loading and failure keep the close control, retry restores tabs", async () => {
  const app = await open("./conversation-bar.fixture.tsx", phone);
  await app.waitFor(title);
  await app.press("text:Sync");
  await app.press(title);
  await app.waitFor("id:detail-syncing");
  await app.press(close);
  await app.waitFor(title);
  await app.press("text:Fail sync");
  await app.press(title);
  await app.waitFor("text:Sync failed");
  await app.press("text:Retry");
  await app.waitFor(launcher);
  await app.press(close);
  await app.waitFor(title);
});

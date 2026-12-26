import { type App, expect, open, test } from "nsh/test";

const fixture = "./conversation-bar.fixture.tsx";
const desktop = { platform: "windows", width: 1280, height: 800, reducedMotion: true } as const;
const title = "id:chat-title-pill", dot = "id:chat-connection-dot";
const create = "id:app-main-surface >> label:New chat", overview = "id:desktop-overview";
const collapse = "id:panel-collapse", expand = "id:chat-panel-key";

function center(app: App, selector: string) {
  const box = app.layout(selector)!;
  expect(box.clipped).toBe(false);
  expect(box.hidden).toBe(false);
  return box.y + box.height / 2;
}

function aligned(app: App, left: 12 | 20, ...keys: string[]) {
  const surface = app.layout("id:app-main-surface")!;
  const bar = app.layout("id:chat-conversation-bar")!;
  const pill = app.layout(title)!;
  expect(bar.y).toBe(surface.y);
  expect(bar.height).toBe(64);
  expect(pill.x - surface.x).toBe(left);
  expect(pill.y - surface.y).toBe(12);
  expect(pill.height).toBe(44);
  const y = center(app, title);
  expect(y - surface.y).toBe(34);
  for (const key of keys) {
    expect(center(app, key)).toBe(y);
    expect(app.layout(key)?.width).toBe(34);
    expect(app.layout(key)?.height).toBe(34);
  }
}

test("classic desktop: header actions share one center through hover, resize, collapse and a new draft", async () => {
  const app = await open(fixture, { ...desktop, colorScheme: "light" });
  await app.waitFor(collapse);
  for (const width of [1280, 1560]) {
    await app.setViewport(width, 800);
    const fixed = app.layout(collapse);
    aligned(app, 20, create, overview, collapse);
    for (const tool of ["id:workspace-new-tab", "label:Maximize pane"]) {
      expect(Math.abs(center(app, tool) - center(app, collapse)) <= 0.5).toBe(true);
    }
    await app.hover(collapse);
    await app.press(collapse);
    await app.waitFor(expand);
    expect(app.layout(expand)).toEqual(fixed);
    for (const key of [create, overview, expand]) {
      await app.hover(key);
      aligned(app, 20, create, overview, expand);
    }
    await app.press(overview);
    await app.waitFor("id:overview-group-person");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:overview-group-person"));
    await app.press(expand);
    await app.waitFor(collapse);
    expect(app.layout(collapse)).toEqual(fixed);
    await app.setColorScheme("dark");
  }
  await app.press(create);
  await app.waitFor(`${title} >> text:New chat`);
  await app.waitFor(expand);
  aligned(app, 20, overview, expand);
  await app.setViewport(720, 800);
  aligned(app, 12, overview);
  singleLine(app, "New chat");
});

function singleLine(app: App, name = "你好~", uiScale = 1) {
  expect(app.texts(title)).toEqual([name]);
  expect(app.shows(dot)).toBe(false);
  expect(app.layout(title)?.height).toBe(44 * uiScale);
  // An empty second row would still move the visible title above center.
  expect(Math.abs(center(app, `${title} >> text:${name}`) - center(app, title))).toBeLessThanOrEqual(1);
}

async function exerciseWork(app: App) {
  const idle = app.layout(title);
  singleLine(app);
  for (const state of ["Running", "Activity", "Approval", "Idle"]) {
    await app.press("id:fixture-work");
    expect(app.texts("id:fixture-work")).toEqual([state]);
    singleLine(app);
    expect(app.layout(title)).toEqual(idle);
  }
}

test("classic desktop: only the title appears during work, approval, startup, disconnect and sync", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:app-nav-devices >> text:Connected");
  for (const width of [1280, 720, 500]) {
    await app.setViewport(width, 800);
    const keys = width === 1280 ? [create, overview, collapse] : [create, overview];
    aligned(app, width === 1280 ? 20 : 12, ...keys);
    await exerciseWork(app);
    await app.press("text:Toggle link");
    if (width === 1280) await app.waitFor("id:app-nav-devices >> text:Disconnected");
    singleLine(app);
    await app.press("text:Toggle link");
  }
  for (const action of ["Start", "Start", "Sync", "Sync", "Fail sync"]) {
    await app.press(`text:${action}`);
    singleLine(app);
  }
  aligned(app, 12, create, overview);
  await app.press(title);
  await app.waitFor("id:session-detail");
});

test("classic mobile: phone and tablet keep one centered title and the details touch target", async () => {
  const app = await open(fixture, { ...desktop, platform: "android", width: 390, height: 844 });
  for (const width of [390, 1200]) {
    await app.setViewport(width, 844);
    await app.waitFor(title);
    await exerciseWork(app);
    expect(app.layout(create)?.height).toBe(44);
    expect(app.shows(overview)).toBe(false);
    // No saved device: the mobile shell replaces the chat with device setup.
    await app.press("text:Toggle link");
    await app.waitFor("id:mobile-onboarding-devices");
    expect(app.shows(title)).toBe(false);
    expect(app.shows(dot)).toBe(false);
    await app.press("text:Toggle link");
    await app.waitFor(title);
    expect(app.shows("id:mobile-onboarding-devices")).toBe(false);
    singleLine(app);
  }
  await app.setViewport(390, 844);
  await app.press(title);
  await app.waitFor("id:session-detail");
});

test("classic title: complete short drafts and a single constrained long line at 150% UI scale", async () => {
  const uiScale = 1.5;
  const app = await open(fixture, { ...desktop, width: 1920, height: 1200, uiScale });
  const text = "id:chat-title-text";
  await app.waitFor(title);
  for (const [button, name] of [["zh", "新对话"], ["en", "New chat"]]) {
    await app.press(`id:fixture-${button}`);
    singleLine(app, name, uiScale);
    // A clamped label still reports its entire string. Compare its actual frame
    // with the same unconstrained native text in the fixture instead.
    const natural = app.layout("id:fixture-title-width")!;
    expect(app.texts("id:fixture-title-width")).toEqual([name]);
    expect(app.layout(text)!.width).toBeGreaterThan(natural.width);
    expect(Math.abs(app.layout(text)!.height - natural.height)).toBeLessThanOrEqual(1);
  }
  await app.press("id:fixture-long");
  // The last draft selected English, so the active conversation exposes New chat.
  await app.waitFor(create);
  // Stay in compact mode: opening the workspace would change the available width.
  const checkCompact = async (width: number) => {
    await app.setViewport(width, 1200);
    const label = app.layout(text)!;
    const pill = app.layout(title)!;
    const line = app.layout("id:fixture-title-width")!;
    expect(Math.abs(label.height - line.height)).toBeLessThanOrEqual(1);
    // Ellipsized text itself may be flagged clipped; the actual controls must not be.
    expect(label.hidden).toBe(false);
    expect(label.width).toBeGreaterThan(0);
    expect(label.x).toBeGreaterThanOrEqual(pill.x);
    expect(label.x + label.width).toBeLessThanOrEqual(pill.x + pill.width);
    expect(Math.abs(label.y + label.height / 2 - center(app, title))).toBeLessThanOrEqual(1);
    let right = pill.x + pill.width;
    for (const key of [create, overview]) {
      expect(Math.abs(center(app, key) - center(app, title))).toBeLessThanOrEqual(1);
      const button = app.layout(key)!;
      expect(button.width).toBe(34 * uiScale);
      expect(right).toBeLessThan(button.x);
      right = button.x + button.width;
    }
    return label.width;
  };
  const wide = await checkCompact(900);
  const narrow = await checkCompact(750);
  expect(narrow).toBeLessThan(wide);
});

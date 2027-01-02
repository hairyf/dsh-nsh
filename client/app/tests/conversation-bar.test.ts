import { type App, expect, open, test } from "nsh/test";

const fixture = "./conversation-bar.fixture.tsx";
const desktop = { platform: "windows", width: 1280, height: 800, reducedMotion: true } as const;
for (const colorScheme of ["light", "dark"] as const) {
  test("desktop welcome heading and draft choices in " + colorScheme, async () => {
    const app = await open(fixture, { ...desktop, colorScheme });
    await app.press("id:fixture-zh");
    await app.waitFor("id:welcome-logo");
    const logo = app.layout("id:welcome-logo")!;
    const title = app.layout("text:今天想做点什么？")!;
    const bar = app.layout("id:desktop-draft-bar")!;
    const card = app.layout("id:app-composer-surface")!;
    expect(logo.width).toBe(32);
    expect(logo.height).toBe(title.height);
    expect(logo.y - title.y).toBe(1);
    expect(logo.x + logo.width <= title.x).toBe(true);
    expect(Math.abs(logo.x + title.x + title.width - 2 * card.x - card.width) <= 2).toBe(true);
    expect(bar.x).toBe(card.x);
    expect(bar.width).toBe(card.width);
    expect(bar.y + bar.height <= card.y).toBe(true);
    await app.setViewport(480, desktop.height);
    await app.press("id:fixture-en");
    const narrowLogo = app.layout("id:welcome-logo")!;
    const english = app.layout("text:What would you like to do?")!;
    expect(narrowLogo.height).toBe(english.height);
    expect(narrowLogo.y - english.y).toBe(2);
  });
}
test("a slow send keeps the draft editable and a lost follow reconnects above existing content", async () => {
  const app = await open(fixture, {
    ...desktop,
    platform: "android",
    width: 390,
    clock: {},
    host: { params: { slowSend: true } },
  });
  await app.keyboard.press("mod+shift+3");
  await app.waitFor("text:Snapshot 1");
  const input = "id:app-composer-input";
  await app.type(input, "hello");
  await app.press("id:app-composer-send");
  await app.waitFor("text:Sent 1");
  await app.type(input, " again");
  expect(app.value(input)).toBe("hello again");
  await app.press("id:drop-follow");
  await app.waitFor("id:remote-reconnecting");
  expect(app.count("id:remote-reconnecting")).toBe(1);
  expect(app.shows("text:Snapshot 1")).toBe(true);
  expect(app.shows("text:Retry sync")).toBe(false);
  expect(app.texts().join(" ").includes("WebSocket")).toBe(false);
  await app.press("id:chat-open-drawer");
  await app.waitFor("id:app-nav-settings");
  await app.back();
  await app.press("id:release-send");
  await app.press("id:restore-follow");
  await app.wait(200);
  await app.press("id:poll-follow");
  await app.waitFor("id:remote-reconnecting", { state: "gone" });
  await app.press("id:drop-follow");
  await app.wait(11000);
  await app.press("id:poll-follow");
  await app.waitFor("text:Retry sync");
  await app.press("id:restore-follow");
  await app.press("text:Retry sync");
  await app.waitFor("text:Retry sync", { state: "gone" });
  expect(app.value(input)).toBe("hello again");
  expect(app.shows("text:Sent 1")).toBe(true);
});

test("sidebar prioritizes live questions and approvals over running and shows turn errors", async () => {
  const app = await open(fixture, desktop);
  await app.keyboard.press("mod+shift+1");
  await app.waitFor("id:sidebar-session-a");
  await app.keyboard.press("mod+shift+5");
  for (const state of ["running", "waiting-question", "waiting-approval", "error"]) {
    if (state !== "running") await app.keyboard.press("mod+shift+9");
    const marker = "id:session-" + state;
    await app.waitFor(marker);
    expect(app.layout(marker)!.x - app.layout("id:sidebar-session-a")!.x < 20).toBe(true);
    expect(app.shows("id:session-running")).toBe(state === "running");
    expect(app.shows("id:chat-loading")).toBe(state === "running");
  }
});
for (const [platform, width] of [
  ["windows", 1200],
  ["android", 390],
] as const) {
  test(`session statistics in the composer at ${width}`, async () => {
    const app = await open(fixture, { ...desktop, platform, width });
    await app.waitFor("id:chat-permission");
    expect(app.shows("id:session-activity")).toBe(false);
    await app.keyboard.press("mod+shift+8");
    await app.waitFor("text:76 turns 129 steps · 50 tok/s");
    await app.press("id:session-activity");
    await app.waitFor("text:Session statistics");
    expect(app.shows("text:1.5s")).toBe(true);
    expect(app.shows("text:1m2s")).toBe(true);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("text:Session statistics"));
    await app.keyboard.press("mod+shift+0");
    await app.waitFor("id:session-activity", { state: "gone" });
  });
}

test("empty composer resumes a stopped queue without sending another prompt", async () => {
  const app = await open(fixture, desktop);
  await app.keyboard.press("mod+shift+7");
  await app.waitFor("label:Resume queue");
  await app.press("id:app-composer-send");
  await app.waitFor("label:Stop generating");
});

for (const [platform, width, colorScheme] of [
  ["windows", 1570, "dark"],
  ["windows", 1280, "light"],
  ["windows", 480, "dark"],
  ["android", 390, "dark"],
  ["ios", 390, "light"],
] as const) {
  test(`classic: reopen a conversation during sync (${platform} ${width})`, async () => {
    const app = await open(fixture, { ...desktop, platform, width, height: 802, colorScheme });
    const syncing = "text:Syncing conversation…";
    const progress = ["3/3", "Fix startup", "75%", "Report"];
    function checkProgress(visible: boolean) {
      if (platform === "windows") expect(app.accessibility("id:app-composer-plus")?.selected).toBe(visible);
      else expect(app.shows("text:Plan mode")).toBe(visible);
      for (const label of progress) expect(app.shows("text:" + label)).toBe(visible);
    }
    const layout = () => [
      app.layout("id:app-message-list")!.height,
      app.layout("id:composer-status-todos")!.y,
    ];
    await app.keyboard.press("mod+shift+1");
    await app.waitFor(syncing);
    await app.keyboard.press("mod+shift+3");
    await app.waitFor("text:Snapshot 1");
    checkProgress(true);
    if (platform === "windows") {
      const message = app.layout("id:app-msg-reply")!;
      const composer = app.layout("id:app-composer-surface")!;
      expect([composer.x, composer.width]).toEqual([message.x, message.width]);
    }
    const before = layout();
    await app.keyboard.press("mod+shift+2");
    await app.waitFor(syncing);
    checkProgress(false);
    expect(app.shows("text:Snapshot 1")).toBe(false);
    await app.keyboard.press("mod+shift+1");
    await app.waitFor("text:Snapshot 1");
    expect(app.shows(syncing)).toBe(false);
    checkProgress(true);
    expect(layout()).toEqual(before);
    await app.press("id:composer-status-todos");
    await app.waitFor("text:Verify startup");
    const trigger = app.layout("id:composer-status-todos")!;
    const goal = app.layout("id:composer-status-goal")!;
    expect(goal.x).toBe(app.layout("id:app-composer-surface")!.x);
    expect(trigger.y).toBe(goal.y);
    expect(app.layout("id:app-message-list")!.height).toBe(before[0]);
    if (platform === "windows") await app.keyboard.press("escape");
    else await app.back();
    await app.waitFor("text:Verify startup", { state: "gone" });
    await app.keyboard.press("mod+shift+3");
    await app.waitFor("text:Snapshot 2");
    expect(layout()).toEqual(before);
    expect(app.shows("text:Snapshot 1")).toBe(false);
    await app.keyboard.press("mod+shift+2");
    await app.keyboard.press("mod+shift+1");
    await app.waitFor("text:Snapshot 2");
    checkProgress(true);
    await app.keyboard.press("mod+shift+3");
    await app.waitFor("text:Snapshot 3");
    checkProgress(false);
    await app.keyboard.press("mod+shift+4");
    await app.keyboard.press("mod+shift+1");
    await app.waitFor(syncing);
    expect(app.shows("text:Snapshot 3")).toBe(false);
    checkProgress(false);
  });
}
test("classic: show cached turn status while waiting for the host", async () => {
  const app = await open(fixture, desktop);
  await app.keyboard.press("mod+shift+1");
  await app.keyboard.press("mod+shift+3");
  await app.waitFor("text:Snapshot 1");
  await app.press("text:Interrupt");
  await app.waitFor("text:Response interrupted");
  const height = app.layout("id:app-message-list")!.height;
  await app.keyboard.press("mod+shift+2");
  await app.keyboard.press("mod+shift+1");
  await app.waitFor("text:Response interrupted");
  expect(app.layout("id:app-message-list")!.height).toBe(height);
  await app.keyboard.press("mod+shift+5");
  await app.waitFor("text:Now: Run tests");
  expect(app.shows("text:Response interrupted")).toBe(false);
  await app.keyboard.press("mod+shift+2");
  await app.keyboard.press("mod+shift+1");
  await app.waitFor("text:Now: Run tests");
  expect(app.shows("id:chat-loading >> text:Working")).toBe(true);
  expect(app.enabled("id:app-composer-send")).toBe(false);
  expect(app.shows("label:Stop generating")).toBe(false);
});

test("classic: oversized messages leave room for cached tasks", async () => {
  const app = await open(fixture, desktop);
  await app.keyboard.press("mod+shift+1");
  await app.keyboard.press("mod+shift+3");
  await app.waitFor("id:composer-status-todos");
  await app.keyboard.press("mod+shift+6");
  await app.keyboard.press("mod+shift+2");
  await app.keyboard.press("mod+shift+1");
  await app.waitFor("id:composer-status-todos");
  expect(app.shows("text:Syncing conversation…")).toBe(true);
});

const title = "id:chat-title-pill",
  dot = "id:chat-connection-dot";
const create = "id:chat-header-new",
  overview = "id:desktop-overview";
const collapse = "id:panel-collapse",
  expand = "id:chat-panel-key";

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
  expect(bar.height).toBe(40);
  if (left === 20) expect(pill.x - surface.x).toBe(left);
  else {
    const drawer = app.layout("id:chat-open-drawer")!;
    expect(pill.x).toBeGreaterThanOrEqual(drawer.x + drawer.width);
  }
  expect(pill.y - surface.y).toBe(6);
  expect(pill.height).toBe(28);
  const y = center(app, title);
  expect(y - surface.y).toBe(20);
  expect(y).toBe(center(app, "id:desktop-title-actions"));
  expect(app.shows(create)).toBe(false);
  for (const key of keys) {
    expect(center(app, key)).toBe(center(app, "id:desktop-title-actions"));
    expect(app.layout(key)?.width).toBe(28);
    expect(app.layout(key)?.height).toBe(28);
  }
}

for (const [platform, width, colorScheme] of [
  ["windows", 1280, "dark"], ["windows", 480, "light"], ["android", 390, "dark"], ["ios", 390, "light"],
] as const) {
  test(`session errors appear once and full notices are accessible on ${platform} ${width}`, async () => {
    const app = await open(fixture, { ...desktop, platform, width, colorScheme, clock: {} });
    await app.press("text:Interrupt");
    await app.waitFor("text:Response interrupted");
    await app.wait(300);
    expect(app.count("text:AUTH: 403 denied")).toBe(1);
    await app.press("text:Toast");
    await app.waitFor("text:Upload failed");
    await app.wait(500);
    const message = "text:" + "Long detail ".repeat(50).trim();
    const detail = app.layout(message);
    expect(detail!.height).toBeGreaterThan(0);
    if (platform === "windows") {
      expect(detail!.height).toBeLessThanOrEqual(22);
      await app.hover(message);
      await app.waitUntil(() => app.count(message) > 1);
      await app.hover(title);
      await app.waitUntil(() => app.count(message) === 1);
    } else {
      expect(detail!.height).toBeLessThanOrEqual(22);
      expect(detail!.y).toBeLessThan(150);
      await app.press(message);
      await app.waitFor("id:notice-details");
      expect(app.texts("id:notice-details").join(" ")).toContain("Long detail ".repeat(49));
      await app.setViewport(width, 400);
      await app.scroll("id:notice-details", 180);
      await app.setViewport(width, desktop.height);
    }
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("text:Upload failed"));
    expect(app.shows("text:AUTH: 403 denied")).toBe(true);
    await app.press("text:Offline");
    await app.waitFor("text:Retry sync");
    expect(app.count("text:Connection lost")).toBe(1);
  });
}

test("classic desktop: title bar actions stay aligned through hover, resize, collapse and a new draft", async () => {
  const app = await open(fixture, { ...desktop, colorScheme: "light" });
  await app.waitFor(collapse);
  for (const width of [1280, 1560]) {
    await app.setViewport(width, 800);
    const fixed = app.layout(collapse);
    aligned(app, 20, overview, collapse);
    const maximize = "label:Maximize pane";
    expect(app.count(maximize)).toBe(1);
    expect(app.layout("id:session-detail-panel")!.y).toBe(app.layout("id:app-main-surface")!.y);
    for (const tool of ["id:workspace-new-tab", maximize]) {
      expect(Math.abs(center(app, tool) - center(app, title)) <= 0.5).toBe(true);
    }
    const zoom = app.layout(maximize)!;
    expect(fixed!.x - zoom.x - zoom.width).toBe(6);
    await app.press(maximize);
    await app.waitFor("label:Restore pane");
    expect(app.shows(title)).toBe(false);
    await app.press("label:Restore pane");
    await app.waitFor(title);
    await app.hover(collapse);
    await app.press(collapse);
    await app.waitFor(expand);
    expect(app.shows(maximize)).toBe(false);
    expect(app.layout(expand)).toEqual(fixed);
    for (const key of [overview, expand]) {
      await app.hover(key);
      aligned(app, 20, overview, expand);
    }
    const anchor = app.layout(overview)!;
    expect(anchor.x + anchor.width + 6).toBe(fixed!.x);
    await app.press(overview);
    await app.waitFor("id:overview-group-person");
    expect(app.layout(overview)).toEqual(anchor);
    expect(app.texts("id:overview-changes")).toEqual(["Review"]);
    expect(app.shows("id:overview-panel")).toBe(width === 1560);
    expect(app.shows("id:overview-popup")).toBe(width === 1280);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:overview-group-person"));
    await app.press(expand);
    await app.waitFor(collapse);
    expect(app.layout(collapse)).toEqual(fixed);
    await app.setColorScheme("dark");
  }
  await app.drag("label:Resize details panel", { x: 250, y: 0 });
  const tab = app.layout("id:detail-tab-new")!;
  const add = app.layout("id:workspace-new-tab")!;
  expect(tab.clipped).toBe(false);
  expect(tab.x + tab.width <= add.x).toBe(true);
  expect(add.x + add.width <= app.layout("label:Maximize pane")!.x).toBe(true);
  await app.press("id:app-nav-chats");
  await app.waitFor(`${title} >> text:New chat`);
  await app.waitFor(expand);
  aligned(app, 20, expand);
  expect(app.shows(overview)).toBe(false);
  await app.setViewport(720, 800);
  aligned(app, 12);
  expect(app.shows(overview)).toBe(false);
  singleLine(app, "New chat");
  expect(app.shows("id:desktop-search-icon")).toBe(false);
  await app.keyboard.press("mod+k");
  await app.waitFor("text:Search chats, workspaces, files, settings and actions");
  await app.keyboard.press("escape");
});

test("desktop overview slides beside the chat, reverses and keeps the draft", async () => {
  const app = await open(fixture, { ...desktop, width: 1560, reducedMotion: false, clock: {},
    storage: { layout_detail_panel_open: "false" } });
  await app.waitFor(expand);
  await app.type("id:app-composer-input", "unsent");
  const chat = "id:overview-chat", panel = "id:overview-panel";
  const initial = app.layout(chat)!;
  const clock = app.clock!;
  clock.pause();
  await app.press(overview);
  await clock.runFor(60);
  expect(app.shows(panel)).toBe(true);
  await clock.runFor(510);
  const card = app.layout(panel)!;
  expect(card.width).toBe(320);
  expect(app.layout(chat)!.width).toBe(initial.width - 336);
  expect(app.layout(chat)!.x).toBe(initial.x);
  expect(app.layout("id:chat-conversation-bar")!.width).toBe(initial.width - 336);
  expect(card.x + card.width + 8).toBe(initial.x + initial.width);
  await app.press(overview);
  await clock.runFor(60);
  expect(app.shows(panel)).toBe(true);
  await app.press(overview);
  await clock.runFor(520);
  expect(app.count(panel)).toBe(1);
  await app.keyboard.press("escape");
  await clock.runFor(540);
  clock.resume();
  expect(app.shows(panel)).toBe(false);
  expect(app.layout(chat)).toEqual(initial);
  expect(app.value("id:app-composer-input")).toBe("unsent");
});

test("desktop overview uses available space, preserves the workspace and closes on navigation", async () => {
  const app = await open(fixture, { ...desktop, width: 1560 });
  await app.waitFor(collapse);
  const chat = "id:overview-chat", panel = "id:overview-panel", popup = "id:overview-popup";
  const before = app.layout(chat);
  await app.press(overview);
  await app.waitFor(popup);
  expect(app.layout(chat)).toEqual(before);
  expect(app.shows("id:session-detail-panel")).toBe(true);
  await app.keyboard.press("escape");
  await app.press(collapse);
  await app.press(overview);
  await app.waitFor(panel);
  await app.setViewport(1920, 800);
  expect(app.layout(chat)!.width).toBe(app.layout("id:overview-host")!.width);
  await app.setViewport(720, 800);
  await app.waitFor(popup);
  expect(app.shows(panel)).toBe(false);
  await app.press("id:overview-files");
  await app.waitFor("id:detail-tab-files");
  expect(app.shows(popup)).toBe(false);
  await app.press(collapse);
  await app.setViewport(1560, 800);
  await app.press(overview);
  await app.waitFor(panel);
  await app.keyboard.press("mod+shift+1");
  await app.waitFor(panel, { state: "gone" });
  await app.press(overview);
  await app.waitFor(panel);
  await app.press("id:app-nav-chats");
  await app.waitFor(overview, { state: "gone" });
  expect(app.shows(panel)).toBe(false);
});

function singleLine(app: App, name = "你好~", uiScale = 1) {
  expect(app.texts(title)).toEqual([name]);
  expect(app.shows(dot)).toBe(false);
  expect(app.layout(title)?.height).toBe(28 * uiScale);
  // An empty second row would still move the visible title above center.
  expect(
    Math.abs(center(app, `${title} >> text:${name}`) - center(app, title)),
  ).toBeLessThanOrEqual(1);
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
    const keys = width === 1280 ? [overview, collapse] : [overview];
    aligned(app, width === 1280 ? 20 : 12, ...keys);
    await exerciseWork(app);
    await app.press("text:Toggle link");
    if (width === 1280) await app.waitFor("id:app-nav-devices >> text:Disconnected");
    singleLine(app);
    await app.press("text:Toggle link");
    if (width === 1280) {
      await app.waitFor("id:app-nav-devices >> text:Connected");
      await app.press(collapse);
      await app.waitFor(expand);
    }
  }
  for (const action of ["Start", "Start", "Sync", "Sync", "Fail sync"]) {
    await app.press(`text:${action}`);
    singleLine(app);
  }
  aligned(app, 12, overview);
  await app.press(title);
  await app.waitFor("id:session-detail");
});

for (const [platform, width, fontScale] of [
  ["android", 320, 1.4],
  ["ios", 360, 1.4],
  ["android", 390, 1],
] as const) {
  test(`classic ${platform}: long title leaves room for the model at ${width}`, async () => {
    const app = await open(fixture, { ...desktop, platform, width, fontScale });
    await app.waitFor(title);
    await app.press("id:fixture-long");
    const model = "id:chat-model";
    const name = model + " >> text:DeepSeek-V4-Flash-Long-Context";
    await app.waitFor(name);
    const box = app.layout(model)!;
    expect(box.width).toBeGreaterThanOrEqual(112);
    expect(app.layout(name)!.width).toBeGreaterThanOrEqual(66);
    expect(app.layout(title)!.width).toBeGreaterThanOrEqual(44);
    expect(app.layout(title)!.x + app.layout(title)!.width).toBeLessThanOrEqual(box.x);
    expect(box.x + box.width).toBeLessThanOrEqual(app.layout(create)!.x);
    for (const id of [title, create, "id:chat-open-drawer"]) {
      expect(Math.abs(center(app, id) - center(app, model))).toBeLessThanOrEqual(1);
    }
    await app.press(model);
    await app.waitFor("id:conversation-choice-dialog");
  });
}

test("classic iOS: new chat opens a draft and hides the header action", async () => {
  const app = await open(fixture, { ...desktop, platform: "ios", width: 390, height: 844 });
  await app.waitFor(create);
  await app.press(create);
  await app.waitFor(`${title} >> text:New chat`);
  expect(app.shows(create)).toBe(false);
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
  const text = title + " >> text:" + "项目规划与进度安排".repeat(30);
  await app.waitFor(title);
  for (const [button, name] of [
    ["zh", "新对话"],
    ["en", "New chat"],
  ]) {
    await app.press(`id:fixture-${button}`);
    singleLine(app, name, uiScale);
    expect(app.layout(title)!.width).toBeGreaterThan(30);
  }
  await app.press("id:fixture-long");
  await app.waitFor(text);
  // Stay in compact mode: opening the workspace would change the available width.
  const checkCompact = async (width: number) => {
    await app.setViewport(width, 1200);
    const label = app.layout(text)!;
    const pill = app.layout(title)!;
    expect(label.height).toBeLessThanOrEqual(20 * uiScale);
    // Ellipsized text itself may be flagged clipped; the actual controls must not be.
    expect(label.hidden).toBe(false);
    expect(label.width).toBeGreaterThan(0);
    expect(label.x).toBeGreaterThanOrEqual(pill.x);
    expect(label.x + label.width).toBeLessThanOrEqual(pill.x + pill.width);
    expect(Math.abs(label.y + label.height / 2 - center(app, title))).toBeLessThanOrEqual(1);
    expect(app.shows(create)).toBe(false);
    const bar = app.layout("id:chat-conversation-bar")!;
    expect(pill.x + pill.width).toBeLessThan(bar.x + bar.width);
    return label.width;
  };
  const wide = await checkCompact(880);
  const narrow = await checkCompact(650);
  expect(narrow).toBeLessThan(wide);
  await app.hover(title);
  await app.waitUntil(() => app.count("text:" + "项目规划与进度安排".repeat(30)) > 1);
});

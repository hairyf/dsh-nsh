import { expect, open, test, type App } from "nsh/test";
import { chrome } from "../../../../../client/app/config/layout";

const fixture = "./sidebar-header.fixture.tsx";
const mode = "id:mode-switch", fold = "id:desktop-fold", surface = "id:app-main-surface";
const atlas = "id:bot-row-bot:a", main = "id:bot-main", pane = "id:bot-sidebar-pane";
const schedules = "id:app-nav-schedules", plugin = "id:app-nav-plugin-supermesh";
const center = (box: { x: number; width: number }) => box.x + box.width / 2;

function navigation(app: App, bot: boolean, rail: boolean, mobile = false) {
  expect(app.shows(plugin)).toBe(!mobile);
  const chip = !mobile && !app.shows(bot ? "id:bot-mobile-drawer" : "id:app-mobile-drawer");
  expect(app.shows("id:desktop-mode-switch")).toBe(chip);
  expect(app.shows("id:bot-mode-mark")).toBe(!bot);
  expect(app.shows("id:mode-chevron")).toBe(!rail && !chip);
  if (chip) {
    const button = app.layout(mode)!;
    const toggle = app.layout(fold)!;
    expect(button.x).toBe(rail ? chrome.sidebar.rail + 12 : toggle.x + toggle.width + 4);
    expect(button.height).toBe(24);
    expect(app.shows("id:desktop-title-search")).toBe(false);
    expect(app.shows("id:desktop-search-icon")).toBe(false);
    const actions = app.layout("id:desktop-title-actions");
    const content = app.layout(surface)!;
    expect(button.x + button.width <= (actions?.x ?? content.x + content.width)).toBe(true);
    expect(app.shows("id:sidebar-header-divider")).toBe(!bot && !rail);
    if (bot) return;
  }
  const rows = bot ? [mode] : ["id:app-nav-chats", schedules, ...(mobile ? [] : [plugin])];
  if (!chip && !bot) rows.unshift(mode);
  const first = app.layout(rows[0])!;
  const mark = app.layout(chip ? "id:app-nav-chats-icon" : bot ? "id:mode-icon-classic" : "id:mode-icon-ds-bot")!;
  expect(first.height).toBe(rail ? 40 : mobile ? 44 : 36);
  expect([mark.width, mark.height]).toEqual(rail ? [19, 19] : [18, 18]);
  if (rail) expect(first.width).toBe(42);
  let y = first.y;
  for (const id of rows) {
    const row = app.layout(id)!;
    const icon = id === mode ? mark : app.layout(`${id}-icon`)!;
    expect([row.x, row.width, row.height, row.clipped]).toEqual([first.x, first.width, first.height, false]);
    expect([icon.x, icon.width, icon.height]).toEqual([mark.x, mark.width, mark.height]);
    expect(Math.abs(row.y - y) <= 1).toBe(true);
    expect(Math.abs(icon.y + icon.height / 2 - row.y - row.height / 2) <= 1).toBe(true);
    if (rail) expect(Math.abs(center(icon) - center(row)) <= 1).toBe(true);
    else expect(app.layout(`${id}-label`)!.x).toBe(mark.x + mark.width + 10);
    y += row.height + (rail ? 4 : 2);
  }
}

function checkRail(app: App, bot: boolean) {
  navigation(app, bot, true);
  const axis = chrome.sidebar.rail / 2;
  for (const id of [fold, schedules, plugin, "id:app-nav-devices", "id:app-nav-settings"]) {
    expect(Math.abs(center(app.layout(id)!) - axis) <= 1).toBe(true);
  }
  if (!bot) return;
  let previous = app.layout("id:app-nav-devices")!;
  for (const id of [plugin, schedules, "id:app-nav-settings"]) {
    const button = app.layout(id)!;
    expect([button.width, button.height, button.clipped]).toEqual([42, 40, false]);
    expect(button.y - previous.y - previous.height).toBe(4);
    previous = button;
  }
  const side = app.layout(pane)!;
  expect([side.x, side.width]).toEqual([0, chrome.sidebar.rail]);
  for (const id of [main, "id:bot-avatar-bot:chief", "id:bot-main-divider",
    atlas, "id:bot-avatar-bot:a", "id:bot-plugins", "id:bot-inbox", "id:bot-compose"]) {
    const box = app.layout(id)!;
    expect(Math.abs(center(box) - axis) <= 1).toBe(true);
    expect(box.x >= side.x && box.x + box.width <= side.x + side.width && !box.clipped).toBe(true);
  }
  const hit = app.layout(main)!;
  const below = app.layout("id:bot-main-divider")!;
  expect(side.y).toBe(0);
  expect([hit.y, below.y - hit.y - hit.height]).toEqual([chrome.titleHeight + 8, 8]);
}

for (const colorScheme of ["dark", "light"] as const) {
  test(`Shell ${colorScheme}: both modes share rail, content edge, row rhythm and icon axis`, async () => {
    const app = await open(fixture, { platform: "windows", width: 1280, height: 900, colorScheme, reducedMotion: true });
    await app.waitFor(plugin);
    await app.waitFor("id:mode-icon-ds-bot");
    navigation(app, false, false);
    const expandedEdge = app.layout(surface)!.x;
    await app.press(mode);
    await app.waitFor(atlas);
    navigation(app, true, false);
    expect(app.layout(surface)!.x).toBe(expandedEdge);
    const originalWidth = app.layout(pane)!.width;
    await app.press(mode);
    await app.waitFor("id:app-composer-input");
    navigation(app, false, false);
    await app.press(fold);
    await app.waitFor("id:app-nav-chats-label", { state: "gone" });
    checkRail(app, false);
    const edge = app.layout(surface)!.x;
    await app.press(mode);
    await app.waitFor(atlas);
    checkRail(app, true);
    await app.press(atlas);
    await app.waitFor("text:Hello Atlas");
    await app.hover(main);
    checkRail(app, true);
    expect(app.layout(surface)!.x).toBe(edge);
    expect(app.accessibility(atlas)?.selected).toBe(true);
    await app.setViewport(1640, 900);
    checkRail(app, true);
    expect(app.layout(surface)!.x).toBe(edge);
    await app.press(fold);
    navigation(app, true, false);
    expect(app.layout(pane)!.width).toBe(originalWidth);
    await app.press(fold);
    checkRail(app, true);
    await app.hover(mode);
    await app.waitFor("text:Back to Classic");
    await app.press(mode);
    await app.waitFor("id:app-composer-input");
    checkRail(app, false);
    expect(app.layout(surface)!.x).toBe(edge);
    await app.press(fold);
    navigation(app, false, false);
  });
}

test("Shell: resizing either sidebar moves the same edge and saves the expanded width", async () => {
  const app = await open(fixture, { platform: "windows", width: 1280, height: 900, reducedMotion: true });
  await app.waitFor(mode);
  const handle = "label:Resize sidebar";
  const classic = "id:app-sidebar-pane";
  await app.drag(handle, { x: 50, y: 0 });
  const wider = app.layout(classic)!.width;
  expect(wider).toBeGreaterThan(chrome.sidebar.initial);
  const edge = app.layout(surface)!.x;
  await app.press(mode);
  await app.waitFor(atlas);
  expect(app.layout(pane)!.width).toBe(wider);
  expect(app.layout(surface)!.x).toBe(edge);
  await app.drag(handle, { x: 200, y: 0 });
  expect(app.layout(pane)!.width).toBe(chrome.sidebar.max);
  await app.drag(handle, { x: -250, y: 0 });
  expect(app.layout(pane)!.width).toBe(chrome.sidebar.min);
  expect(JSON.parse(app.storage()["desktop.sidebar"]).width).toBe(chrome.sidebar.min);
  const narrowEdge = app.layout(surface)!.x;
  await app.press(mode);
  await app.waitFor("id:app-composer-input");
  expect(app.layout(classic)!.width).toBe(chrome.sidebar.min);
  expect(app.layout(surface)!.x).toBe(narrowEdge);
});

for (const folded of [true, false]) {
  test(`Shell: desktop.sidebar folded=${folded} survives a mode drawer and switches both ways`, async () => {
    const saved = { width: 310, folded };
    const app = await open(fixture, { platform: "windows", width: 1280, height: 900, reducedMotion: true,
      storage: { "app.mode": "ds-bot", "desktop.sidebar": JSON.stringify(saved) } });
    const preference = () => JSON.parse(app.storage()["desktop.sidebar"]);
    await app.waitFor(atlas);
    navigation(app, true, folded);
    await app.press(atlas);
    await app.waitFor("text:Hello Atlas");
    await app.type("id:bot-input", "Bot draft");
    await app.setViewport(580, 900);
    await app.press("id:chat-open-drawer");
    await app.waitFor("id:bot-mobile-drawer");
    navigation(app, true, false);
    await app.keyboard.press("escape");
    await app.waitFor("id:bot-mobile-drawer", { state: "gone" });
    await app.setViewport(1280, 900);
    navigation(app, true, folded);
    expect(preference()).toEqual(saved);
    await app.press(fold);
    navigation(app, true, !folded);
    expect(preference()).toEqual({ ...saved, folded: !folded });
    await app.press(mode);
    await app.waitFor("id:app-composer-input");
    navigation(app, false, !folded);
    await app.type("id:app-composer-input", "Classic draft");
    await app.setViewport(1280, 450);
    await app.press("id:chat-open-drawer");
    await app.waitFor(mode);
    navigation(app, false, false);
    await app.press(mode);
    await app.waitFor("id:bot-input");
    await app.setViewport(1280, 900);
    navigation(app, true, !folded);
    expect(preference()).toEqual({ ...saved, folded: !folded });
    expect(app.value("id:bot-input")).toBe("Bot draft");
    await app.keyboard.press("mod+shift+m");
    await app.waitFor("id:app-composer-input");
    navigation(app, false, !folded);
    expect(app.value("id:app-composer-input")).toBe("Classic draft");
  });
}

test("Shell: Classic and Bot share the detail width, title bar toggle and drag preference", async () => {
  const app = await open(fixture, {
    platform: "windows", width: 1200, height: 800, colorScheme: "dark", reducedMotion: true,
    storage: { "desktop.detail.width": "380", "ds-bot.detail.width": "490" },
  });
  const expand = "id:chat-panel-key", collapse = "id:panel-collapse";
  const classic = "id:session-detail-panel", bot = "id:bot-detail-pane";
  await app.waitFor(expand);
  await app.press(expand);
  await app.waitFor(classic);
  const edge = app.layout(classic)!.x;
  const key = app.layout(collapse);
  await app.press(collapse);
  await app.press(mode);
  await app.waitFor(atlas);
  await app.press(atlas);
  await app.waitFor("text:Hello Atlas");
  await app.press("id:bot-details");
  await app.waitFor(bot);
  expect(Math.abs(app.layout(bot)!.x - edge)).toBeLessThan(2);
  const hideDetails = "id:bot-close-details";
  expect(app.layout(hideDetails)).toEqual(key);
  await app.drag("label:Resize details panel", { x: -42, y: 0 });
  const resized = app.layout(bot)!.x;
  expect(resized).toBeLessThan(edge);
  await app.press(hideDetails);
  await app.waitFor(bot, { state: "gone" });
  await app.press(expand);
  await app.waitFor(bot);
  expect(app.layout(bot)!.x).toBe(resized);
  await app.press(mode);
  await app.waitFor(expand);
  await app.press(expand);
  await app.waitFor(classic);
  expect(Math.abs(app.layout(classic)!.x - resized)).toBeLessThan(2);
});

test("Shell: Bot details use the Classic sheet without folding the sidebar", async () => {
  const app = await open(fixture, { platform: "windows", width: 1280, height: 900, reducedMotion: true,
    storage: { "desktop.sidebar": JSON.stringify({ width: 284, folded: false }) } });
  await app.waitFor(mode);
  await app.press(mode);
  await app.waitFor(atlas);
  await app.press(atlas);
  await app.waitFor("text:Hello Atlas");
  await app.press("id:bot-details");
  await app.waitFor("id:bot-detail-pane");
  expect(app.layout("id:bot-detail-pane")!.width).toBeLessThanOrEqual(360);
  for (const key of ["ctrl+plus", "ctrl+plus", "ctrl+0"]) {
    await app.keyboard.press(key);
    const details = app.layout("id:bot-detail-pane")!;
    const composer = app.layout("id:bot-composer-surface")!;
    const messages = app.layout("id:app-message-list")!;
    expect(composer.x + composer.width + 24 <= details.x).toBe(true);
    expect(messages.x + messages.width <= details.x).toBe(true);
  }
  await app.setViewport(900, 900);
  await app.waitFor("label:Resize chat details");
  expect(app.layout(pane)!.width).toBe(284);
  expect(JSON.parse(app.storage()["desktop.sidebar"]).folded).toBe(false);
  await app.setViewport(1280, 900);
  await app.waitFor("label:Resize details panel");
  navigation(app, true, false);
  await app.setViewport(900, 900);
  await app.waitFor("label:Resize chat details");
  await app.keyboard.press("escape");
  await app.waitFor("id:bot-detail-pane", { state: "gone" });
  navigation(app, true, false);
  expect(JSON.parse(app.storage()["desktop.sidebar"]).folded).toBe(false);
  await app.press(mode);
  await app.waitFor("id:app-composer-input");
  navigation(app, false, false);
});

for (const platform of ["windows", "android", "ios"] as const) {
  test(`Shell ${platform}: drawer and inline navigation keep matching row sizes`, async () => {
    const app = await open(fixture, { platform, width: 390, height: 844, reducedMotion: true });
    await app.waitFor("id:chat-open-drawer");
    await app.press("id:chat-open-drawer");
    await app.waitFor(schedules);
    navigation(app, false, false, platform !== "windows");
    await app.press(mode);
    await app.waitFor(main);
    navigation(app, true, false, platform !== "windows");
    await app.press(mode);
    await app.waitFor("id:app-composer-input");
  });
}

import { expect, open, test } from "nsh/test";

const fixture = "./sidebar-header.fixture.tsx";
const desktop = { platform: "windows", width: 1280, height: 840, reducedMotion: true } as const;
const settings = "id:app-nav-settings";
const back = "id:settings-back-to-app";
const general = "id:app-settings-display-page";
const group = "id:settings-group-ds-bot";
const section = "id:settings-nav-ds-bot-workspace";
const workspace = "id:app-ds-bot-workspace-page";

test("classic settings match group names and forget disabled or removed adapter pages", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:mode-switch");
  await app.type("id:app-composer-input", "classic draft");
  await app.press(settings);
  await app.waitFor(general);
  expect(app.texts("id:settings-group-general")).toEqual(["General settings"]);
  expect(app.texts(group)).toEqual(["DS Bot"]);
  await app.type("id:settings-sidebar-search", "ds BOT");
  expect(app.shows("id:settings-nav-display")).toBe(false);
  for (const id of ["workspace", "models", "memory"]) {
    await app.press(`id:settings-nav-ds-bot-${id}`);
    await app.waitFor(`id:app-ds-bot-${id}-page`);
  }
  for (const shortcut of ["mod+shift+d", "mod+shift+x"]) {
    await app.press(section);
    await app.waitFor(workspace);
    await app.keyboard.press(shortcut);
    await app.waitFor(general);
    expect(app.shows(group)).toBe(false);
    expect(app.shows(section)).toBe(false);
    expect(app.shows(workspace)).toBe(false);
    if (shortcut.endsWith("d")) {
      await app.keyboard.press(shortcut);
      await app.waitFor(group);
      expect(app.shows(general)).toBe(true);
    }
  }
  await app.press(back);
  await app.waitFor("id:app-composer-input");
  expect(app.value("id:app-composer-input")).toBe("classic draft");
  await app.press("id:app-nav-plugins");
  await app.waitFor("id:plugins-page");
});

test("changing devices discards the open plugin settings page", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:mode-switch");
  await app.press(settings);
  await app.press(section);
  await app.waitFor(workspace);
  await app.keyboard.press("mod+shift+i");
  await app.waitFor(general);
  expect(app.shows(workspace)).toBe(false);
});

test("Bot footer and search share classic settings without losing the draft or pane", async () => {
  const app = await open(fixture, { ...desktop, colorScheme: "dark" });
  await app.waitFor("id:mode-switch");
  await app.press("id:mode-switch");
  await app.waitFor("id:bot-row-bot:a");
  await app.press("id:bot-row-bot:a");
  await app.waitFor("text:Hello Atlas");
  await app.type("id:bot-input", "unsent");
  for (const entry of ["footer", "search"]) {
    if (entry === "footer") await app.press(settings);
    else {
      await app.keyboard.press("mod+k");
      await app.type("id:bot-search", "Settings");
      await app.press("id:bot-search >> text:Settings");
    }
    await app.waitFor(general);
    await app.waitFor(group);
    expect(app.shows("id:bot-search")).toBe(false);
    await app.press("id:desktop-title-search");
    expect(app.shows("id:bot-search")).toBe(false);
    expect(app.shows("text:Search chats on this computer")).toBe(false);
    await app.press(section);
    await app.waitFor(workspace);
    for (const id of ["bot-team-settings", "bot-team-plugins", "bot-plugins", "app-nav-plugins", "plugins-page", "mode-plugins-back"]) {
      expect(app.shows(`id:${id}`)).toBe(false);
    }
    if (entry === "footer") await app.press(back);
    else await app.keyboard.press("escape");
    await app.waitFor("id:bot-input");
    expect(app.value("id:bot-input")).toBe("unsent");
    expect(app.shows("text:Hello Atlas")).toBe(true);
    expect(app.storage()["app.mode"]).toBe("ds-bot");
  }
  await app.press("id:app-nav-plugin-supermesh");
  await app.waitFor("id:supermesh-panel");
  await app.press(settings);
  await app.waitFor(general);
  await app.keyboard.press("escape");
  await app.waitFor("id:supermesh-panel");
  expect(app.accessibility("id:app-nav-plugin-supermesh")?.selected).toBe(true);
});

for (const platform of ["android", "ios"] as const) {
  test(`${platform}: mode drawer closes before settings and restores the conversation`, async () => {
    const app = await open(fixture, { platform, width: 390, height: 840, reducedMotion: true });
    await app.press("id:chat-open-drawer");
    await app.press("id:mode-switch");
    await app.waitFor("id:bot-row-bot:a");
    await app.press("id:bot-row-bot:a");
    await app.waitFor("text:Hello Atlas");
    await app.type("id:bot-input", "phone draft");
    await app.press("id:bot-back");
    await app.waitFor("id:bot-mobile-drawer");
    await app.press(settings);
    await app.waitFor("id:app-settings-page");
    expect(app.shows("id:bot-mobile-drawer")).toBe(false);
    await app.type("id:settings-search", "learning");
    await app.press("id:settings-entry-ds-bot-memory");
    await app.waitFor("id:app-ds-bot-memory-page");
    await app.press("id:compact-page-back");
    await app.waitFor("id:app-settings-page");
    if (platform === "android") await app.back();
    else await app.press("id:compact-page-back");
    await app.waitFor("id:bot-input");
    expect(app.shows("id:bot-mobile-drawer")).toBe(false);
    expect(app.value("id:bot-input")).toBe("phone draft");
    expect(app.shows("text:Hello Atlas")).toBe(true);
  });
}

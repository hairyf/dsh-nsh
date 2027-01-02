import { expect, open, test } from "nsh/test";

const fixture = "../sidebar/sidebar-header.fixture.tsx";
const desktop = { platform: "windows", width: 1280, height: 840, reducedMotion: true } as const;
const settings = "id:app-nav-settings";
const back = "id:settings-back-to-app";
const general = "id:app-settings-display-page";
const group = "id:settings-group-ds-bot";
const section = "id:settings-nav-ds-bot-workspace";
const workspace = "id:app-ds-bot-workspace-page";

for (const platform of ["windows", "android"] as const) {
  test(platform + " voice settings recheck the selected provider on return", async () => {
    const mobile = platform === "android";
    const app = await open(fixture, { ...desktop, platform, width: mobile ? 390 : 1280 });
    if (mobile) await app.press("id:chat-open-drawer");
    await app.press(settings);
    const prefix = mobile ? "id:settings-entry-" : "id:settings-nav-";
    await app.waitFor(prefix + "providers");
    expect(app.shows(prefix + "provider-google")).toBe(false);
    expect(app.shows(prefix + "provider-openai")).toBe(false);
    await app.press(mobile ? "id:settings-entry-ds-bot-live" : "id:settings-nav-ds-bot-live");
    await app.press("id:bot-live-providers");
    await app.waitFor("id:provider-key");
    if (!mobile) expect(app.accessibility(prefix + "providers")?.selected).toBe(true);
    expect(app.shows("text:Google")).toBe(true);
    const toggle = "role:switch[Enable Google]";
    if (app.accessibility(toggle)?.checked !== "true") await app.press(toggle);
    await app.type("id:provider-key", "test-only");
    await app.press("id:key-save");
    await app.waitFor("text:Configured");
    if (mobile) await app.back();
    else await app.press("id:provider-back");
    await app.waitFor("text:Credentials detected · live-test");
  });
}

for (const [platform, width] of [["windows", 1280], ["windows", 500], ["android", 390], ["ios", 390]] as const) {
  test(`${platform} ${width}: Bot sidebar shares plugin details, skills and connectors without losing drafts`, async () => {
    const compact = width < 900;
    const app = await open(fixture, { ...desktop, platform, width, colorScheme: compact ? "dark" : "light" });
    if (compact) await app.press("id:chat-open-drawer");
    await app.press("id:mode-switch");
    await app.waitFor("id:bot-plugins");
    const plugins = app.layout("id:bot-plugins")!;
    const inbox = app.layout("id:bot-inbox")!;
    expect(plugins.x + plugins.width <= inbox.x && !plugins.clipped).toBe(true);
    expect(plugins.y + plugins.height / 2).toBe(inbox.y + inbox.height / 2);
    await app.press("id:bot-row-bot:a");
    await app.waitFor("text:Hello Atlas");
    await app.type("id:bot-input", "unsent");
    if (compact) await app.press(platform === "windows" ? "id:chat-open-drawer" : "id:bot-back");
    await app.press("id:bot-plugins");
    await app.waitFor("id:mode-sidebar-content >> id:plugins-page");
    expect(app.shows("id:bot-mobile-drawer")).toBe(false);
    if (!compact) {
      const side = app.layout("id:bot-sidebar-pane")!;
      expect(app.layout("id:plugins-page")!.x >= side.x + side.width - 1).toBe(true);
      expect(app.accessibility("id:bot-plugins")?.selected).toBe(true);
    }
    await app.press("id:plugins-tab-installed");
    await app.press("id:plugin-item-ds-bot");
    await app.waitFor("id:plugin-details");
    expect(app.shows("id:compact-page-back")).toBe(false);
    if (platform === "android") await app.back();
    else await app.press("id:plugin-details-back");
    await app.waitFor("id:plugins-page");
    await app.press("id:library-tab-connectors");
    await app.waitFor("id:library-connectors-page");
    await app.press("id:library-tab-skills");
    await app.waitFor("id:skills-create");
    if (platform === "android") await app.back();
    else if (compact) await app.press("id:compact-page-back");
    else await app.press("id:bot-row-bot:a");
    await app.waitFor("id:bot-input");
    expect(app.value("id:bot-input")).toBe("unsent");
    expect(app.storage()["app.mode"]).toBe("ds-bot");
  });
}

test("Bot opens skill creation in a new classic draft", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:mode-switch");
  await app.press("id:mode-switch");
  await app.press("id:bot-plugins");
  await app.press("id:library-tab-skills");
  await app.waitFor("id:skills-create");
  await app.press("id:skills-create");
  await app.waitFor("id:app-composer-input");
  expect(app.value("id:app-composer-input")).toBe("/skill-creator ");
});

for (const shortcut of ["mod+shift+d", "mod+shift+x", "mod+shift+i"]) {
  test(`Bot clears open plugin details on disable, removal or device change (${shortcut})`, async () => {
    const app = await open(fixture, desktop);
    await app.waitFor("id:mode-switch");
    await app.press("id:mode-switch");
    await app.press("id:bot-plugins");
    await app.press("id:plugins-tab-installed");
    await app.press("id:plugin-item-ds-bot");
    await app.waitFor("id:plugin-details");
    await app.keyboard.press(shortcut);
    await app.waitFor("id:mode-sidebar-content", { state: "gone" });
    expect(app.shows("id:plugin-details")).toBe(false);
    expect(app.shows("id:plugins-page")).toBe(false);
  });
}

test("classic settings match group names and forget disabled or removed adapter pages", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:mode-switch");
  await app.type("id:app-composer-input", "classic draft");
  await app.press(settings);
  await app.waitFor(general);
  expect(app.texts("id:settings-group-general")).toEqual(["Preferences"]);
  expect(app.texts(group)).toEqual(["Bots"]);
  const search = "id:settings-sidebar-search";
  await app.type(search, "BoTs");
  expect(app.shows("id:settings-nav-display")).toBe(false);
  expect(app.shows(section)).toBe(true);
  await app.clear(search);
  await app.type(search, "DS Bot replies");
  expect(app.shows("id:settings-nav-display")).toBe(true);
  expect(app.shows(section)).toBe(false);
  await app.clear(search);
  await app.type(search, "ds BOT");
  expect(app.shows("id:settings-nav-display")).toBe(true);
  for (const id of ["workspace", "models", "memory"]) {
    await app.press(`id:settings-nav-ds-bot-${id}`);
    await app.waitFor(`id:app-ds-bot-${id}-page`);
  }
  for (const shortcut of ["mod+shift+d", "mod+shift+x"]) {
    await app.press(section);
    await app.waitFor(workspace);
    await app.keyboard.press(shortcut);
    await app.waitFor(general);
    expect(app.shows("id:settings-nav-display")).toBe(false);
    expect(app.shows(group)).toBe(false);
    expect(app.shows(section)).toBe(false);
    expect(app.shows(workspace)).toBe(false);
    if (shortcut.endsWith("d")) {
      await app.keyboard.press(shortcut);
      await app.waitFor(group);
      expect(app.shows("id:settings-nav-display")).toBe(true);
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
  await app.waitFor("id:app-composer-input");
  expect(app.shows(workspace)).toBe(false);
  await app.press(settings);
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
    expect(app.shows("text:Search chats, workspaces, files, settings and actions")).toBe(false);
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

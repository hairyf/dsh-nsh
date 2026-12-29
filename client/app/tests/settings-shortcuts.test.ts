import { expect, open, test } from "nsh/test";

const fixture = "./detail-panel.fixture.tsx";
// NSH 0.11.1's headless driver delivers raw KeyDown events on Linux only.
const desktop = { platform: "linux", width: 1280, height: 840, reducedMotion: true } as const;

test("settings: recording rejects conflicts and updates active shortcuts and hints", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:app-composer-input");
  await app.press("id:app-nav-settings");
  await app.type("id:settings-sidebar-search", "keyboard");
  await app.press("id:settings-nav-shortcuts");
  await app.waitFor("id:app-settings-shortcuts-page");
  await app.press("id:shortcut-change-settings");
  await app.keyboard.press("mod+k");
  await app.waitFor("text:Shortcut already used by Search chats");
  await app.keyboard.press("escape");
  await app.waitFor("id:shortcut-change-settings");
  expect(app.shows("id:shortcut-reset-settings")).toBe(false);
  await app.press("id:shortcut-change-settings");
  await app.keyboard.press("mod+shift+y");
  await app.waitFor("id:shortcut-reset-settings");
  await app.press("id:shortcut-change-search");
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("id:shortcut-reset-search");
  expect(app.texts("id:desktop-title-search").join("")).toContain("Ctrl+Shift+P");
  await app.press("id:shortcut-reset-search");
  expect(app.texts("id:desktop-title-search").join("")).toContain("Ctrl+K");
  await app.press("id:settings-back-to-app");
  await app.waitFor("id:app-composer-input");
  await app.keyboard.press("mod+shift+y");
  await app.waitFor("id:settings-sidebar");
  await app.press("id:settings-nav-shortcuts");
  await app.press("id:shortcut-reset-all");
  expect(app.shows("id:shortcut-reset-settings")).toBe(false);
  await app.press("id:settings-back-to-app");
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-sidebar");
});

for (const platform of ["windows", "android"] as const) {
  test("settings: " + platform + " searches compact preferences", async () => {
    const app = await open(fixture, { ...desktop, platform, width: 390 });
    await app.waitFor("id:app-composer-input");
    await app.press("id:chat-open-drawer");
    await app.press("id:app-nav-settings");
    await app.type("id:settings-search", "Preferences");
    for (const id of ["display", "appearance", "shortcuts"]) {
      expect(app.shows("id:settings-entry-" + id)).toBe(true);
    }
    expect(app.shows("id:settings-entry-about")).toBe(false);
    await app.press("id:settings-entry-shortcuts");
    await app.waitFor("id:shortcut-change-search");
    await app.press("id:compact-page-back");
    await app.waitFor("id:settings-entry-display");
  });
}

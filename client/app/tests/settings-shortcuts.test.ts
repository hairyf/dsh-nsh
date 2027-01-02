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
  await app.waitFor("text:Shortcut already used by Unified search");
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
    const app = await open(fixture, {
      ...desktop,
      platform,
      width: 390,
      host: { params: { execution: true } },
    });
    await app.waitFor("id:app-composer-input");
    await app.press("id:chat-open-drawer");
    await app.press("id:app-nav-settings");
    expect(app.shows("id:settings-entry-mcp")).toBe(false);
    await app.type("id:settings-search", "Preferences");
    for (const id of ["display", "appearance"]) {
      expect(app.shows("id:settings-entry-" + id)).toBe(true);
    }
    expect(app.shows("id:settings-entry-shortcuts")).toBe(platform === "windows");
    expect(app.shows("id:settings-entry-about")).toBe(false);
    await app.press("id:settings-entry-display");
    const language = platform === "windows" ? "id:settings-choice-language" : "id:settings-segment-language";
    await app.waitFor(language);
    const label = app.layout("text:Language")!;
    expect(app.layout(language)!.y).toBeGreaterThan(label.y + label.height);
    const delivery = app.layout("text:Messages during generation")!;
    expect(app.layout("text:Add to queue")!.y).toBeGreaterThan(delivery.y + delivery.height);
    await app.press("text:Add to queue");
    await app.waitFor("text:Send new messages after the current reply finishes.");
    await app.press("id:compact-page-back");
    await app.press("id:settings-entry-appearance");
    await app.waitFor("id:work-pref-transcriptView");
    const work = app.layout("id:work-preferences >> text:Work details")!;
    const display = app.layout("id:work-pref-transcriptView")!;
    expect(display.x).toBeGreaterThan(work.x + work.width);
    expect(display.y).toBeLessThan(work.y + work.height);
    const timing = app.layout("id:work-preferences >> text:When to collapse work details")!;
    expect(app.layout("id:work-pref-collapseTiming")!.y).toBeGreaterThan(timing.y + timing.height);
    await app.press("id:compact-page-back");
    if (platform === "windows") {
      await app.press("id:settings-entry-shortcuts");
      await app.waitFor("id:shortcut-change-search");
      const shortcut = app.layout("text:Unified search")!;
      expect(app.layout("id:shortcut-change-search")!.y).toBeGreaterThan(
        shortcut.y + shortcut.height,
      );
      await app.press("id:compact-page-back");
    }
    await app.waitFor("id:settings-entry-display");
    await app.type("id:settings-search", "Execution");
    await app.waitFor("id:settings-entry-personal >> text:Execution");
    expect(app.shows("id:settings-entry-appearance")).toBe(false);
    await app.press("id:settings-entry-personal");
    await app.waitFor("id:app-settings-personal-page >> text:Execution");
    await app.waitFor("id:settings-default-model");
    await app.waitFor("text:Auxiliary model reasoning effort");
    await app.waitFor("text:Chat titles reasoning effort");
    expect(app.shows("text:Translation")).toBe(false);
    const title = app.layout("text:Primary model")!;
    const picker = app.layout("id:settings-default-model")!;
    expect(picker.y).toBeGreaterThan(title.y + title.height);
  });
}

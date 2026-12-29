import { expect, open, test } from "nsh/test";

const panel = "id:app-nav-plugin-supermesh";
const more = "id:app-nav-more";
const memory = "id:app-nav-plugin-memory";
const schedules = "id:app-nav-schedules";
const mode = "id:mode-switch";
const fixture = "./sidebar-header.fixture.tsx";

for (const [platform, width, height, colorScheme] of [
  ["windows", 1280, 840, "light"], ["windows", 500, 840, "dark"],
  ["android", 390, 840, "dark"], ["ios", 390, 844, "light"],
  ["android", 960, 480, "light"], ["ios", 1180, 820, "dark"],
] as const) {
  test(`${platform} ${width}: mode sidebar opens host pages and returns to the same mode`, async () => {
    const app = await open(fixture, { platform, width, height, colorScheme, reducedMotion: true });
    const desktop = platform === "windows";
    const wide = desktop && width >= 900;
    if (!wide) await app.press("id:chat-open-drawer");
    await app.waitFor("text:Go to DS Bot");
    expect(app.shows(panel)).toBe(desktop);
    expect(app.shows(memory)).toBe(true);
    expect(app.shows(more)).toBe(false);
    expect(app.shows(`${schedules}-label`)).toBe(true);
    await app.press(mode);
    await app.waitFor("id:bot-row-bot:a");
    for (const id of ["id:app-nav-chats", "id:app-nav-plugins"]) expect(app.shows(id)).toBe(false);
    const plugins = app.layout("id:bot-plugins")!;
    for (const id of ["id:bot-inbox", "id:bot-compose"]) {
      if (desktop) await app.hover(id);
      const button = app.layout(id)!;
      expect([button.width, button.height, button.y, button.clipped]).toEqual([
        plugins.width, plugins.height, plugins.y, false,
      ]);
    }
    expect(app.shows("id:sidebar-header-divider")).toBe(!wide);
    if (!wide) {
      const divider = app.layout("id:sidebar-header-divider")!;
      const switcher = app.layout(mode)!;
      expect(divider.y - switcher.y - switcher.height).toBe(10);
      expect(divider.y < app.layout("id:bot-row-bot:a")!.y).toBe(true);
    }
    expect(app.count(schedules)).toBe(1);
    expect(app.shows(`${schedules}-label`)).toBe(false);
    expect(app.shows(panel)).toBe(false);
    expect(app.shows(more)).toBe(desktop);
    expect(app.shows(memory)).toBe(!desktop);
    const device = app.layout("id:app-nav-devices")!;
    let edge = device.x + device.width;
    for (const id of [desktop ? more : memory, schedules, "id:app-nav-settings"]) {
      const button = app.layout(id)!;
      const size = desktop ? 28 : 40; // Gallery adds 2pt hit slop on each touch edge.
      expect([button.width, button.height, button.clipped]).toEqual([size, size, false]);
      expect(button.x - edge).toBe(4);
      expect(button.y + size / 2).toBe(device.y + device.height / 2);
      edge = button.x + size;
    }
    if (desktop) {
      expect(app.texts("id:app-nav-devices").join(" ").includes("deliberately long device name")).toBe(true);
      await app.hover(schedules);
      await app.waitFor("text:Schedules");
    }
    if (wide) {
      await app.press("id:bot-row-bot:a");
      await app.waitFor("text:Hello Atlas");
      await app.type("id:bot-input", "unsent");
      await app.press("id:desktop-fold");
    }
    await app.press(schedules);
    await app.waitFor("id:schedules-list-pane");
    if (wide) {
      const side = app.layout("id:bot-sidebar-pane")!;
      expect(app.layout("id:schedules-list-pane")!.x >= side.x + side.width - 1).toBe(true);
      expect(app.accessibility(schedules)?.selected).toBe(true);
      expect(app.shows("id:compact-page-back")).toBe(false);
      await app.press("id:desktop-fold");
      expect(app.layout("id:bot-sidebar-pane")!.width > side.width).toBe(true);
    } else {
      if (platform === "android") await app.back();
      else await app.press("id:compact-page-back");
      await app.waitFor("id:schedules-list-pane", { state: "gone" });
    }
    if (desktop) {
      await app.press(more);
      await app.waitFor(memory);
      await app.press(panel);
      await app.waitFor("id:supermesh-panel");
      await app.waitFor(panel, { state: "gone" });
      if (wide) {
        const side = app.layout("id:bot-sidebar-pane")!;
        expect(app.layout("id:supermesh-panel")!.x >= side.x + side.width - 1).toBe(true);
        expect(app.accessibility(schedules)?.selected).toBe(false);
        expect(app.accessibility(more)?.selected).toBe(true);
        await app.press("id:bot-row-bot:a");
      } else await app.press("id:compact-page-back");
    } else expect(app.shows(panel)).toBe(false);
    await app.waitFor("id:supermesh-panel", { state: "gone" });
    expect(app.storage()["app.mode"]).toBe("ds-bot");
    if (wide) {
      expect(app.value("id:bot-input")).toBe("unsent");
      expect(app.shows("text:Hello Atlas")).toBe(true);
    }
    await app.press(mode);
    await app.waitFor("id:app-composer-input");
  });
}

test("disabling or uninstalling an open sidebar adapter removes its route and item", async () => {
  const app = await open(fixture, { platform: "windows", width: 1280, height: 840, reducedMotion: true });
  await app.waitFor(panel);
  await app.press(mode);
  await app.waitFor("id:bot-row-bot:a");
  for (const action of ["mod+shift+j", "mod+shift+u"]) {
    await app.press(more);
    await app.waitFor(memory);
    await app.press(panel);
    await app.waitFor("id:supermesh-panel");
    await app.keyboard.press(action);
    await app.waitFor("id:mode-sidebar-content", { state: "gone" });
    expect(app.shows(panel)).toBe(false);
    expect(app.shows(more)).toBe(false);
    expect(app.shows(memory)).toBe(true);
    expect(app.shows(schedules)).toBe(true);
    expect(app.shows("id:ds-bot-root")).toBe(true);
    if (action.endsWith("j")) {
      await app.keyboard.press(action);
      await app.waitFor(more);
      expect(app.shows(memory)).toBe(false);
      expect(app.shows("id:supermesh-panel")).toBe(false);
    }
  }
});

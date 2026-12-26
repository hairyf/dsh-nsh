import { expect, open, test } from "nsh/test";

const panel = "id:app-nav-plugin-supermesh";
const schedules = "id:app-nav-schedules";
const mode = "id:mode-switch";
const fixture = "./sidebar-header.fixture.tsx";

for (const [platform, width, height, colorScheme] of [
  ["windows", 1280, 840, "light"], ["windows", 500, 840, "dark"],
  ["android", 390, 840, "dark"], ["ios", 390, 844, "light"],
] as const) {
  test(`${platform} ${width}: mode sidebar opens host pages and returns to the same mode`, async () => {
    const app = await open(fixture, { platform, width, height, colorScheme, reducedMotion: true });
    const wide = width >= 840;
    if (!wide) await app.press("id:chat-open-drawer");
    await app.waitFor(panel);
    await app.waitFor("text:Go to DS Bot");
    await app.press(mode);
    await app.waitFor("id:bot-row-bot:a");
    for (const id of ["id:app-nav-chats", "id:app-nav-plugins"]) expect(app.shows(id)).toBe(false);
    const divider = app.layout("id:sidebar-header-divider")!;
    expect(app.layout(mode)!.y < app.layout(schedules)!.y).toBe(true);
    expect(app.layout(schedules)!.y < app.layout(panel)!.y).toBe(true);
    expect(app.layout(panel)!.y + app.layout(panel)!.height <= divider.y).toBe(true);
    expect(divider.y < app.layout("id:bot-row-bot:a")!.y).toBe(true);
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
    await app.press(panel);
    await app.waitFor("id:supermesh-panel");
    if (wide) {
      const side = app.layout("id:bot-sidebar-pane")!;
      expect(app.layout("id:supermesh-panel")!.x >= side.x + side.width - 1).toBe(true);
      expect(app.accessibility(schedules)?.selected).toBe(false);
      expect(app.accessibility(panel)?.selected).toBe(true);
      await app.press("id:bot-row-bot:a");
    } else await app.press("id:compact-page-back");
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
    await app.press(panel);
    await app.waitFor("id:supermesh-panel");
    await app.keyboard.press(action);
    await app.waitFor("id:mode-sidebar-content", { state: "gone" });
    expect(app.shows(panel)).toBe(false);
    expect(app.shows(schedules)).toBe(true);
    expect(app.shows("id:ds-bot-root")).toBe(true);
    if (action.endsWith("j")) {
      await app.keyboard.press(action);
      await app.waitFor(panel);
      expect(app.shows("id:supermesh-panel")).toBe(false);
    }
  }
});

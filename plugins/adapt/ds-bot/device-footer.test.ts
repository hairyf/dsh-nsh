import { expect, open, test } from "nsh/test";

for (const [platform, width, height, colorScheme] of [
  ["windows", 1280, 840, "light"],
  ["windows", 500, 840, "dark"],
  ["android", 390, 840, "light"],
  ["android", 840, 390, "dark"],
  ["ios", 390, 844, "dark"],
] as const) {
  test(`${platform} ${width}: mode footer opens devices and shared settings directly`, async () => {
    const app = await open("./mode.fixture.tsx", { platform, width, height, colorScheme, reducedMotion: true });
    const foldable = platform === "windows" && width >= 840;
    const desktopDrawer = platform === "windows" && !foldable;
    const reopen = async () => {
      if (!desktopDrawer) return;
      await app.press("id:chat-open-drawer");
      await app.waitFor("id:bot-mobile-drawer");
    };
    await app.press("id:connect");
    await app.press("id:ready");
    await app.waitFor("id:app-composer-input");
    await app.press("id:enable-mode");
    if (!foldable) await app.press("id:chat-open-drawer");
    await app.waitFor("id:mode-switch");
    const devices = "id:app-nav-devices", settings = "id:app-nav-settings";
    await app.waitFor(`${devices} >> text:Connected`);
    const classic = app.layout(devices)!;
    const tool = app.layout(settings)!;
    await app.press("id:mode-switch");
    await app.waitFor("id:ds-bot-root");
    await app.waitFor(`${devices} >> text:Connected`);
    const checkFooter = (rail: boolean) => {
      for (const id of ["bot-settings", "bot-plugins", "bot-classic"]) {
        expect(app.shows(`id:${id}`)).toBe(false);
      }
      const side = app.layout(desktopDrawer ? "id:bot-mobile-drawer" : "id:bot-sidebar-pane")!;
      const device = app.layout(devices)!;
      const button = app.layout(settings)!;
      expect(device.x >= side.x && button.x + button.width <= side.x + side.width + 1).toBe(true);
      const bottom = side.y + side.height;
      if (rail) {
        expect(side.width < 100 && device.y + device.height <= button.y).toBe(true);
        expect(Math.abs(bottom - button.y - button.height - 8) <= 1).toBe(true);
      } else {
        expect(device.height).toBe(classic.height);
        expect(button.width).toBe(tool.width);
        expect(button.height).toBe(tool.height);
        expect(device.x + device.width <= button.x).toBe(true);
        expect(Math.abs(bottom - device.y - device.height - 8) <= 1).toBe(true);
      }
    };
    checkFooter(false);
    if (foldable) {
      await app.press("id:desktop-fold");
      checkFooter(true);
    }
    const actions = foldable ? ["system"] : platform === "ios" ? ["button"] : ["button", "system"];
    for (const action of actions) {
      await app.press(devices);
      await app.waitFor("id:mode-sidebar-content >> id:app-devices-page");
      expect(app.count("id:app-devices-page")).toBe(1);
      expect(app.shows("id:mobile-host-sheet")).toBe(false);
      expect(app.shows("id:mode-devices-back")).toBe(false);
      expect(app.count("id:compact-page-back")).toBe(foldable ? 0 : 1);
      if (!foldable) {
        const surface = app.layout("id:app-main-surface")!;
        const back = app.layout("id:compact-page-back")!;
        const content = app.layout("id:app-devices-page")!;
        expect(content.y >= back.y + back.height - 1).toBe(true);
        expect(Math.abs(content.x - surface.x) <= 1).toBe(true);
        expect(Math.abs(content.width - surface.width) <= 1).toBe(true);
      }
      if (platform !== "windows") {
        expect(app.shows("id:host-reopen-onboarding")).toBe(true);
        await app.waitFor("id:mobile-pair-input");
        if (platform === "android" && action === "system") {
          const local = "id:mobile-devices-switch-local";
          const entry = app.layout(local)!;
          const viewport = app.layout("id:app-devices-page")!;
          const overflow = entry.y + entry.height - viewport.y - viewport.height;
          if (overflow > 0) await app.scroll("id:app-devices-page", overflow + 12);
          expect(app.layout(local)!.clipped).toBe(false);
          await app.press(local);
          await app.waitFor("id:mobile-local-install");
          expect(app.shows("id:compact-page-back")).toBe(false);
          expect(app.shows("id:host-reopen-onboarding")).toBe(false);
          await app.back();
          await app.waitFor("id:mobile-pair-input");
          expect(app.count("id:compact-page-back")).toBe(1);
        }
      } else await app.waitFor("id:devices-add-ssh");
      if (foldable) {
        const side = app.layout("id:bot-sidebar-pane")!;
        expect(app.layout("id:app-devices-page")!.x >= side.x + side.width - 1).toBe(true);
        expect(app.accessibility(devices)?.selected).toBe(true);
      } else expect(app.shows("id:bot-mobile-drawer")).toBe(false);
      if (action === "button") await app.press("id:compact-page-back");
      else if (platform === "android") await app.back();
      else await app.keyboard.press("escape");
      await app.waitFor("id:app-devices-page", { state: "gone" });
      // With no chat selected, returning to a narrow desktop reopens its drawer.
      if (desktopDrawer) await app.waitFor("id:bot-mobile-drawer");
      checkFooter(foldable);
    }
    if (foldable) await app.press(devices);
    await app.press(settings);
    const first = foldable ? "id:app-settings-display-page" : "id:app-settings-page";
    await app.waitFor(first);
    for (const id of ["bot-team-settings", "bot-team-plugins", "mode-plugins-back", "plugins-page", "app-nav-plugins", "settings-nav-plugins", "settings-entry-plugins"]) {
      expect(app.shows(`id:${id}`)).toBe(false);
    }
    if (foldable) {
      await app.press("id:settings-nav-ds-bot-workspace");
      await app.waitFor("id:app-ds-bot-workspace-page");
      await app.press("id:settings-back-to-app");
      await app.waitFor("id:mode-sidebar-content >> id:app-devices-page");
      await app.keyboard.press("escape");
      await app.waitFor("id:mode-sidebar-content", { state: "gone" });
    } else {
      await app.type("id:settings-search", "DS Bot");
      expect(app.shows("id:settings-entry-display")).toBe(false);
      await app.press("id:settings-entry-ds-bot-workspace");
      await app.waitFor("id:app-ds-bot-workspace-page");
      if (platform === "android") await app.back();
      else await app.press("id:compact-page-back");
      await app.waitFor(first);
      await app.press("id:compact-page-back");
    }
    await reopen();
    await app.waitFor("id:mode-switch");
    expect(app.storage()["app.mode"]).toBe("ds-bot");
    checkFooter(foldable);
    await app.press("id:mode-switch");
    await app.waitFor("id:app-composer-input");
    if (foldable) expect(app.shows("id:mode-chevron")).toBe(false);
    expect(app.shows("id:ds-bot-root")).toBe(false);
  });
}

test("desktop: devices share one live pane with schedules and adapters, and preserve the chat draft", async () => {
  const app = await open("./sidebar-header.fixture.tsx", {
    platform: "windows", width: 1280, height: 840, colorScheme: "dark", reducedMotion: true,
  });
  const devices = "id:app-nav-devices";
  const pane = "id:mode-sidebar-content";
  const page = "id:app-devices-page";
  const row = "id:bot-row-bot:a";
  await app.waitFor("id:mode-switch");
  await app.press("id:mode-switch");
  await app.waitFor(row);
  await app.press(row);
  await app.waitFor("text:Hello Atlas");
  await app.type("id:bot-input", "keep my draft");
  const openDevices = async () => {
    await app.press(devices);
    await app.waitFor(`${pane} >> ${page}`);
    const side = app.layout("id:bot-sidebar-pane")!;
    const content = app.layout(page)!;
    expect(content.x >= side.x + side.width - 1).toBe(true);
    expect(content.width > 0 && content.x + content.width <= 1281).toBe(true);
    expect(app.count(pane)).toBe(1);
    expect(app.accessibility(devices)?.selected).toBe(true);
    expect(app.shows("id:compact-page-back")).toBe(false);
    expect(app.shows("id:mode-devices-back")).toBe(false);
  };
  for (const action of ["escape", "session"] as const) {
    await openDevices();
    if (action === "escape") await app.keyboard.press("escape");
    else await app.press(row);
    await app.waitFor(pane, { state: "gone" });
    await app.waitFor("text:Hello Atlas");
    expect(app.value("id:bot-input")).toBe("keep my draft");
  }
  await openDevices();
  for (const [button, destination] of [
    ["id:app-nav-schedules", "id:schedules-list-pane"],
    ["id:app-nav-plugin-supermesh", "id:supermesh-panel"],
  ]) {
    await app.press(button);
    await app.waitFor(destination);
    expect(app.accessibility(devices)?.selected).toBe(false);
    expect(app.shows(page)).toBe(false);
    await openDevices();
    expect(app.shows(destination)).toBe(false);
    expect(app.accessibility(button)?.selected).toBe(false);
  }
  await app.keyboard.press("mod+shift+i");
  await app.waitFor(pane, { state: "gone" });
  expect(app.shows(page)).toBe(false);
});

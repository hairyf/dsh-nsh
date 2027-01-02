import { expect, open, test } from "nsh/test";

for (const [platform, width, height, colorScheme] of [
  ["windows", 1280, 840, "light"],
  ["windows", 500, 840, "dark"],
  ["android", 390, 840, "light"],
  ["android", 840, 390, "dark"],
  ["ios", 390, 844, "dark"],
] as const) {
  test(`${platform} ${width}: mode footer shares device navigation and keeps settings separate`, async () => {
    const app = await open("../mode/mode.fixture.tsx", {
      platform,
      width,
      height,
      colorScheme,
      reducedMotion: true,
    });
    const foldable = platform === "windows" && width >= 900;
    const drawer = !foldable;
    const reopen = async () => {
      if (!drawer) return;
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
      for (const id of ["bot-settings", "bot-classic"]) {
        expect(app.shows(`id:${id}`)).toBe(false);
      }
      expect(app.count("id:bot-plugins")).toBe(1);
      const side = app.layout(drawer ? "id:bot-mobile-drawer" : "id:bot-sidebar-pane")!;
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
      if (platform !== "windows") {
        await app.waitFor("id:mobile-host-sheet");
        expect(app.shows("id:bot-mobile-drawer")).toBe(false);
        expect(app.shows("id:app-devices-page")).toBe(false);
        await app.press("id:host-manage-devices");
      }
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
        expect(app.shows("id:host-reopen-onboarding")).toBe(false);
        await app.waitFor("id:mobile-scan-submit");
        if (platform === "android" && action === "system") {
          const local = "id:mobile-devices-switch-local";
          const entry = app.layout(local)!;
          const viewport = app.layout("id:app-devices-page")!;
          const overflow = entry.y + entry.height - viewport.y - viewport.height;
          if (overflow > 0) await app.scroll("id:app-devices-page", overflow + 12);
          expect(app.layout(local)!.clipped).toBe(false);
          await app.press(local);
          await app.waitFor("id:mobile-local-install");
          expect(app.count("id:compact-page-back")).toBe(1);
          expect(app.shows("id:host-reopen-onboarding")).toBe(false);
          await app.back();
          await app.waitFor("id:mobile-scan-submit");
          expect(app.count("id:compact-page-back")).toBe(1);
        }
      } else await app.waitFor("id:devices-ssh-add");
      if (foldable) {
        const side = app.layout("id:bot-sidebar-pane")!;
        expect(app.layout("id:app-devices-page")!.x >= side.x + side.width - 1).toBe(true);
        expect(app.accessibility(devices)?.selected).toBe(true);
      } else expect(app.shows("id:bot-mobile-drawer")).toBe(false);
      if (action === "button") await app.press("id:compact-page-back");
      else if (platform === "android") await app.back();
      else await app.keyboard.press("escape");
      await app.waitFor("id:app-devices-page", { state: "gone" });
      // With no chat selected, returning to a compact pane reopens its drawer.
      if (drawer) await app.waitFor("id:bot-mobile-drawer");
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
      await app.type("id:settings-search", "Bots");
      expect(app.shows("id:settings-entry-display")).toBe(false);
      expect(app.shows("id:settings-entry-ds-bot-workspace")).toBe(true);
      await app.clear("id:settings-search");
      await app.type("id:settings-search", "DS Bot");
      expect(app.shows("id:settings-entry-display")).toBe(true);
      expect(app.shows("id:settings-entry-appearance")).toBe(false);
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
    expect(app.accessibility(button)?.selected).toBe(true);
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

const hostSheet = "id:mobile-host-sheet";
const botDrawer = "id:bot-mobile-drawer";
const devices = "id:app-nav-devices";
const mode = "id:mode-switch";
const sidebarFixture = "./sidebar-header.fixture.tsx";
const phone = { width: 390, height: 840, reducedMotion: true };

for (const platform of ["android", "ios"] as const) {
  test(`${platform}: cancelling the same device sheet keeps the chat and draft`, async () => {
    const app = await open(sidebarFixture, {
      ...phone, platform, colorScheme: platform === "android" ? "dark" : "light",
    });
    await app.waitFor("id:chat-open-drawer");
    await app.press("id:chat-open-drawer");
    await app.press(devices);
    await app.waitFor(hostSheet);
    const classic = app.texts(hostSheet);
    await app.back();
    await app.waitFor(hostSheet, { state: "gone" });
    await app.press("id:chat-open-drawer");
    await app.press(mode);
    await app.waitFor("id:bot-row-bot:a");
    await app.press("id:bot-row-bot:a");
    await app.waitFor("text:Hello Atlas");
    await app.type("id:bot-input", "keep this draft");
    const openSheet = async () => {
      await app.press("id:bot-back");
      await app.waitFor(botDrawer);
      await app.press(devices);
      await app.waitFor(hostSheet);
      expect(app.count(hostSheet)).toBe(1);
      expect(app.texts(hostSheet)).toEqual(classic);
      expect(app.shows(botDrawer)).toBe(false);
      expect(app.shows("id:app-devices-page")).toBe(false);
    };
    for (const action of ["back", "escape", "pair"]) {
      await openSheet();
      if (action === "back") await app.back();
      else if (action === "escape") await app.keyboard.press("escape");
      else {
        await app.press("id:host-option-remote");
        await app.waitFor("id:mobile-scan-submit");
        expect(app.shows("id:mobile-pair-input")).toBe(false);
        await app.press("id:mobile-pair-toggle");
        await app.waitFor("id:mobile-pair-input");
        await app.press("id:compact-page-back");
      }
      await app.waitFor(hostSheet, { state: "gone" });
      expect(app.shows(botDrawer)).toBe(false);
      expect(app.value("id:bot-input")).toBe("keep this draft");
      expect(app.shows("text:Hello Atlas")).toBe(true);
    }
    await openSheet();
    await app.press("id:host-reopen-onboarding");
    await app.waitFor("id:mobile-onboarding-devices");
    expect(app.shows(hostSheet)).toBe(false);
  });
}

for (const platform of ["android", "ios"] as const) {
  test(`${platform}: many paired computers and bottom actions stay reachable in landscape`, async () => {
    const app = await open(sidebarFixture, {
      platform, width: 840, height: 390, reducedMotion: true, safeArea: { top: 18, bottom: 18, left: 44, right: 44 },
      storage: { "app.mode": "ds-bot" },
    });
    await app.waitFor(botDrawer);
    await app.keyboard.press("mod+shift+p");
    await app.press(devices);
    await app.waitFor(hostSheet);
    const last = "id:host-reopen-onboarding";
    const first = app.layout("id:host-option-computer-pc-0")!;
    expect(first.x >= 44 && first.x + first.width <= 840 - 44).toBe(true);
    await app.scroll(hostSheet, 1200);
    expect(app.layout("id:host-option-computer-pc-8")?.clipped).toBe(false);
    expect(app.layout("id:host-manage-devices")?.clipped).toBe(false);
    expect(app.layout(last)?.clipped).toBe(false);
    await app.press(last);
    await app.waitFor("id:mobile-onboarding-devices");
  });
}

for (const [reason, shortcut] of [["disabled", "mod+shift+d"], ["removed", "mod+shift+x"], ["device changed", "mod+shift+i"]]) {
  test(`Android: the host sheet closes on scope invalidation (${reason})`, async () => {
    const app = await open(sidebarFixture, {
      ...phone, platform: "android", storage: { "app.mode": "ds-bot" },
    });
    await app.waitFor(botDrawer);
    await app.press(devices);
    await app.waitFor(hostSheet);
    await app.keyboard.press(shortcut);
    await app.waitFor(hostSheet, { state: "gone" });
    expect(app.shows("id:app-devices-page")).toBe(false);
    if (reason !== "device changed") {
      await app.waitFor("id:app-composer-input");
      await app.press("id:chat-open-drawer");
      await app.press(devices);
      await app.waitFor(hostSheet);
      await app.back();
      expect(app.shows(hostSheet)).toBe(false);
    }
  });
}

test("Android: paired device failure keeps the current draft and success restores the new device", async () => {
  const app = await open(sidebarFixture, {
    ...phone, platform: "android", storage: {
      "app.mode": "ds-bot",
      'app.mode:["remote","pc-1","nsh"]': "ds-bot",
    },
  });
  await app.waitFor("id:bot-row-bot:a");
  await app.press("id:bot-row-bot:a");
  await app.waitFor("text:Hello Atlas");
  await app.type("id:bot-input", "draft on this phone");
  await app.keyboard.press("mod+shift+p");
  for (const id of ["pc-0", "pc-1"]) {
    await app.press("id:bot-back");
    await app.press(devices);
    await app.waitFor(hostSheet);
    await app.press(`id:host-option-computer-${id}`);
    if (id === "pc-0") {
      expect(app.texts("id:host-option-computer-pc-0").join(" ")).toContain("Tap to retry");
      await app.back();
      await app.waitFor("text:Details", { state: "gone" });
      expect(app.value("id:bot-input")).toBe("draft on this phone");
      expect(app.storage()["mobile.connection.v1"]).toBe(undefined);
    }
    await app.waitFor(hostSheet, { state: "gone" });
  }
  await app.waitFor(`${devices} >> text:Computer 1`);
  expect(JSON.parse(app.storage()["mobile.connection.v1"]).mode.computerId).toBe("pc-1");
  await app.press("id:bot-row-bot:a");
  await app.waitFor("text:Hello Atlas");
  expect(app.value("id:bot-input")).toBe("");
  await app.type("id:bot-input", "keep this device draft");
  // The connection success toast owns Escape while visible.
  await app.waitFor("text:Computer 1", { state: "gone", timeout: 8_000 });
  const current = app.storage()["mobile.connection.v1"];
  for (const exit of ["button", "system", "escape"]) {
    await app.press("id:bot-back");
    await app.press(devices);
    await app.press("id:host-option-local");
    await app.waitFor("id:mobile-local-install");
    expect(app.count("id:compact-page-back")).toBe(1);
    expect(app.shows("id:host-reopen-onboarding")).toBe(false);
    if (exit === "button") await app.press("id:compact-page-back");
    else if (exit === "system") await app.back();
    else await app.keyboard.press("escape");
    await app.waitFor("id:mobile-local-install", { state: "gone" });
    await app.waitFor("text:Hello Atlas");
    expect(app.shows("id:mobile-pair-input")).toBe(false);
    expect(app.value("id:bot-input")).toBe("keep this device draft");
    expect(app.storage()["mobile.connection.v1"]).toBe(current);
  }
});

for (const platform of ["android", "ios"] as const) {
  test(`${platform}: leaving setup from the sheet or returning from management preserves the Bot draft`, async () => {
    const app = await open(sidebarFixture, {
      ...phone, platform, colorScheme: platform === "android" ? "dark" : "light",
      storage: { "app.mode": "ds-bot" },
    });
    await app.waitFor("id:bot-row-bot:a");
    await app.press("id:bot-row-bot:a");
    await app.waitFor("text:Hello Atlas");
    await app.type("id:bot-input", "unsent before setup");
    const current = app.storage()["mobile.connection.v1"];
    for (const entry of ["sheet", "manager"]) {
      for (const exit of platform === "android" ? ["button", "system"] : ["button"]) {
        await app.press("id:bot-back");
        await app.press(devices);
        await app.waitFor(hostSheet);
        expect(app.count("id:host-reopen-onboarding")).toBe(1);
        const manager = entry === "manager";
        await app.press(manager ? "id:host-manage-devices" : "id:host-reopen-onboarding");
        const page = manager ? "id:app-devices-page" : "id:mobile-onboarding-devices";
        const back = manager ? "id:compact-page-back" : "id:onboarding-back-to-app";
        await app.waitFor(page);
        expect(app.shows("id:host-reopen-onboarding")).toBe(false);
        expect(app.count(back)).toBe(1);
        if (exit === "system") await app.back();
        else await app.press(back);
        await app.waitFor(page, { state: "gone" });
        await app.waitFor("text:Hello Atlas");
        expect(app.value("id:bot-input")).toBe("unsent before setup");
        expect(app.storage()["app.mode"]).toBe("ds-bot");
        expect(app.storage()["mobile.connection.v1"]).toBe(current);
        expect(app.shows(hostSheet)).toBe(false);
        expect(app.shows(botDrawer)).toBe(false);
      }
    }
  });
}

test("Android: leaving reopened setup keeps an empty Bot drawer dismissed", async () => {
  const app = await open(sidebarFixture, {
    ...phone, platform: "android", storage: { "app.mode": "ds-bot" },
  });
  await app.waitFor(botDrawer);
  await app.back();
  await app.waitFor(botDrawer, { state: "gone" });
  await app.press("id:chat-open-drawer");
  await app.press(devices);
  await app.press("id:host-reopen-onboarding");
  await app.waitFor("id:mobile-onboarding-devices");
  await app.back();
  await app.waitFor("id:bot-empty-compose");
  expect(app.shows(botDrawer)).toBe(false);
  expect(app.shows(hostSheet)).toBe(false);
  await app.press("id:chat-open-drawer");
  await app.waitFor(botDrawer);
});

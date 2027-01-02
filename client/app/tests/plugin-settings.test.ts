import { expect, open, test } from "nsh/test";

for (const [platform, width] of [
  ["windows", 1415],
  ["android", 320],
] as const) {
  test("plugin catalog details and unsupported interfaces on " + platform, async () => {
    const app = await open("./plugin-settings.fixture.tsx", { platform, width, height: 844 });
    const unsupported = "@deepseek-ai/dsh-experimental-plugin-market-bundle";
    await app.waitFor("id:plugin-item-example");
    expect(app.shows("id:plugin-item-@deepseek-ai/dsh-experimental-tool-worktree")).toBe(false);
    expect(app.shows("id:plugin-item-" + unsupported)).toBe(false);
    await app.type("id:plugins-search", "example");
    await app.press("id:plugin-item-example");
    await app.waitFor("id:plugin-details");
    await app.press("id:plugin-details-install");
    await app.waitFor("id:plugins-install-spec");
    expect(app.value("id:plugins-install-spec")).toBe("example");
    await app.press("text:Cancel");
    await app.press("id:plugin-details-back");
    expect(app.value("id:plugins-search")).toBe("example");
    await app.press("label:Clear plugin search");
    await app.press("id:plugins-tab-installed");
    expect(app.shows("id:plugin-item-" + unsupported)).toBe(false);
    await app.press("id:plugins-tab-unsupported");
    expect(app.shows("id:plugin-item-@deepseek-ai/dsh-web-app")).toBe(false);
    await app.press("id:plugin-item-@deepseek-ai/dsh-client-ui-settings-shell");
    await app.waitFor("text:Not yet available in NSH: Terminal settings.");
    await app.press("id:plugin-details-back");
    expect(app.shows("id:plugin-enabled-" + unsupported)).toBe(false);
    expect(app.shows("id:plugins-manual-install")).toBe(false);
    await app.press("id:plugin-item-" + unsupported);
    await app.waitFor("text:Browse plugins from a custom index.");
    expect(app.shows("id:plugin-details-toggle")).toBe(false);
    expect(app.shows("id:plugin-switch-plugin-market")).toBe(false);
    expect(app.shows("id:plugin-details-install")).toBe(false);
    await app.press("id:plugin-details-back");
    await app.waitFor("id:plugin-item-" + unsupported);
  });
}

test("an installed single component reloads its missing Host entry and toggles it persistently", async () => {
  const app = await open("./plugin-settings.fixture.tsx", {
    platform: "windows",
    width: 1220,
    height: 1100,
  });
  const item = "id:plugin-item-test-provider";
  const toggle = "id:plugin-switch-ui-provider";
  await app.waitFor(item);
  await app.press(item);
  await app.waitFor("text:Not loaded");
  expect(app.enabled(toggle)).toBe(true);
  await app.press(toggle);
  await app.waitFor("text:Running");
  await app.press(toggle);
  await app.waitFor("text:Off");
  await app.press("id:plugin-details-back");
  await app.press(item);
  await app.waitFor("text:Off");
  await app.press(toggle);
  await app.waitFor("text:Running");
});

for (const [platform, width, colorScheme] of [
  ["windows", 1140, "light"],
  ["windows", 390, "dark"],
  ["android", 360, "light"],
  ["ios", 390, "dark"],
] as const) {
  test(`plugin updates on ${platform} ${width}`, async () => {
    const app = await open("./plugin-settings.fixture.tsx", {
      platform,
      width,
      height: 820,
      colorScheme,
      reducedMotion: true,
    });
    const chip = "id:plugin-update-test-legacy";
    const dialog = "id:plugin-update-dialog";
    const run = "id:plugin-update-run";
    const checkIncompatibleCard = async () => {
      const item = "id:plugin-item-test-legacy";
      const card = "id:plugin-card-test-legacy";
      expect(app.enabled(item)).toBe(true);
      expect(app.shows("id:plugin-enabled-test-legacy")).toBe(false);
      expect(app.viewStyle(item)?.effectiveOpacity).toBe(0.5);
      expect(app.viewStyle(chip)?.effectiveOpacity).toBe(1);
      expect(app.enabled(chip)).toBe(true);
      if (platform === "windows") {
        const background = app.viewStyle(card)?.backgroundColor;
        await app.hover(item);
        expect(app.viewStyle(card)?.backgroundColor).toBe(background);
        await app.hover(chip);
        expect(app.viewStyle(card)?.backgroundColor).toBe(background);
      }
    };
    await app.waitFor(chip);
    if (app.layout(chip)?.clipped) await app.scroll("id:plugins-page", 1200);
    await checkIncompatibleCard();
    expect(app.shows("id:plugin-update-test-optional")).toBe(false);
    expect(app.shows("id:plugin-update-test-bundled")).toBe(false);
    expect(app.shows("id:plugin-enabled-test-bundled")).toBe(false);
    expect(app.shows("id:plugin-menu-test-optional")).toBe(false);
    expect(app.shows("id:plugin-item-test-legacy >> text:alpha")).toBe(true);
    expect(app.shows("id:plugin-item-test-optional >> text:preview")).toBe(true);
    expect(app.shows("id:plugin-item-test-bundled >> text:alpha")).toBe(false);
    for (const selector of [
      chip,
      "id:plugin-update-test-config",
      "id:plugin-settings-test-config",
      "id:plugin-enabled-test-config",
      "id:plugin-menu-test-config",
    ]) {
      expect(app.layout(selector)?.clipped).toBe(false);
      expect(app.enabled(selector)).toBe(true);
    }
    const configChip = "id:plugin-update-test-config";
    if (platform === "windows") await app.hover(configChip);
    await app.press("id:plugin-item-test-config");
    const detailUpdate = "id:plugin-details-update";
    await app.waitFor(detailUpdate);
    const updateButton = app.layout(detailUpdate)!;
    const toggle = app.layout("id:plugin-details-toggle")!;
    expect(updateButton.clipped).toBe(false);
    expect(updateButton.x + updateButton.width).toBeLessThanOrEqual(toggle.x);
    await app.press(detailUpdate);
    const loading = "text:Loading update details…";
    await app.waitFor(loading);
    const message = app.layout(loading)!;
    const frame = app.layout(dialog)!;
    const version = app.layout("text:1.0.0 → 1.1.0")!;
    const centerY = (version.y + version.height + app.layout(run)!.y) / 2;
    expect(Math.abs(message.x + message.width / 2 - (frame.x + frame.width / 2))).toBeLessThan(2);
    // The spinner and gap sit above the label in the centered loading group.
    expect(Math.abs(message.y + message.height / 2 - (18 + 8) / 2 - centerY)).toBeLessThan(2);
    await app.press("id:plugin-update-close");
    await app.waitFor(dialog, { state: "gone" });
    await app.press("id:plugin-details-back");
    await app.press("id:plugin-menu-test-legacy");
    await app.waitFor("text:Remove");
    expect(app.shows("text:Enable")).toBe(false);
    expect(app.enabled("label:Remove")).toBe(true);
    expect(app.shows("text:View details")).toBe(false);
    await app.keyboard.press("escape");
    await app.press("id:plugin-item-test-legacy");
    await app.waitFor("id:plugin-details");
    await app.waitFor("text:Incompatible with this DSH version");
    await app.press("id:plugin-details-back");
    await app.press(chip);
    await app.waitFor("id:plugin-release-retry");
    expect(app.shows("id:settings-save")).toBe(false);
    await app.press("id:plugin-release-retry");
    await app.waitFor("text:Changes in 1.1.0");
    const bounds = app.layout(dialog)!;
    const button = app.layout(run)!;
    expect(button.clipped).toBe(false);
    if (platform === "windows") {
      expect(bounds.height).toBeLessThanOrEqual(500);
      expect(bounds.width).toBeLessThanOrEqual(580);
    } else {
      expect(bounds.width).toBe(width);
      expect(bounds.height).toBe(820);
    }
    await app.scroll("id:plugin-release-notes", 2400);
    await app.waitFor("text:End of notes");
    expect(app.layout(run)).toEqual(button);
    if (platform === "windows") await app.keyboard.press("escape");
    else await app.press("id:plugin-update-close");
    await app.waitFor(dialog, { state: "gone" });
    await app.press("id:plugins-tab-installed");
    await checkIncompatibleCard();
    await app.press("id:plugin-item-test-legacy");
    await app.press(detailUpdate);
    await app.waitFor("text:Changes in 1.1.0");
    await app.press(run);
    await app.waitFor("text:Offline");
    await app.press(run);
    await app.waitFor(dialog, { state: "gone" });
    await app.waitFor(detailUpdate, { state: "gone" });
    await app.press("id:plugin-details-back");
    await app.waitFor(chip, { state: "gone" });
    await app.waitFor("id:plugin-enabled-test-legacy");
    expect(app.accessibility("id:plugin-enabled-test-legacy")?.checked).toBe("false");
    expect(app.shows("id:plugin-item-test-legacy >> text:Disabled")).toBe(false);
    expect(app.shows("id:plugin-item-test-legacy >> text:alpha")).toBe(false);
    expect(app.viewStyle("id:plugin-item-test-legacy")?.opacity ?? 1).toBe(1);
    expect(app.shows("id:plugin-update-test-config")).toBe(true);
  });
}

test("plugin search clears on Escape and manual install reopens empty", async () => {
  const app = await open("./plugin-settings.fixture.tsx", {
    platform: "windows",
    width: 900,
    height: 820,
    reducedMotion: true,
  });
  await app.waitFor("id:plugin-item-test-config");
  await app.type("id:plugins-search", "no-such-plugin");
  await app.waitFor("text:No matching plugins found");
  await app.keyboard.press("escape");
  await app.waitFor("id:plugin-item-test-config");
  expect(app.value("id:plugins-search")).toBe("");
  await app.press("id:plugins-manual-install");
  await app.type("id:plugins-install-spec", "example");
  const spec = app.layout("id:plugins-install-spec")!;
  const registry = app.layout("id:plugins-registry")!;
  expect(registry.x).toBeGreaterThanOrEqual(spec.x + spec.width + 8);
  expect(Math.abs(registry.y + registry.height / 2 - spec.y - spec.height / 2)).toBeLessThan(2);
  await app.press("text:Cancel");
  await app.waitFor("id:plugins-install-spec", { state: "gone" });
  await app.press("id:plugins-manual-install");
  await app.waitFor("id:plugins-install-spec");
  expect(app.value("id:plugins-install-spec")).toBe("");
});

for (const [platform, width, colorScheme] of [
  ["windows", 1140, "light"],
  ["windows", 390, "dark"],
  ["windows", 500, "light"],
  ["windows", 560, "dark"],
  ["android", 360, "light"],
  ["android", 320, "dark"],
  ["ios", 430, "light"],
  ["ios", 390, "dark"],
] as const) {
  test(`plugin installation waits for a click and installs the verified version on ${platform} ${width}`, async () => {
    const app = await open("./plugin-settings.fixture.tsx", {
      platform,
      width,
      height: 820,
      colorScheme,
      reducedMotion: true,
    });
    await app.type("id:plugins-search", "example");
    expect(app.shows("id:plugin-enabled-example")).toBe(false);
    await app.press("id:plugin-install-example");
    await app.waitUntil(() => app.enabled("id:plugins-install-run"));
    expect(app.value("id:plugins-install-spec")).toBe("example");
    expect(app.texts("id:plugins-install-run")).toEqual(["Install"]);
    const spec = app.layout("id:plugins-install-spec")!;
    const registry = app.layout("id:plugins-registry")!;
    expect(registry.clipped).toBe(false);
    if (width < 560) {
      expect(registry.y).toBeGreaterThanOrEqual(spec.y + spec.height + 8);
      expect(Math.abs(registry.x + registry.width - spec.x - spec.width)).toBeLessThan(2);
    } else {
      expect(registry.x).toBeGreaterThanOrEqual(spec.x + spec.width + 8);
    }
    await app.press("id:plugins-registry");
    await app.press("text:Custom address");
    const address = app.layout("id:plugins-custom-registry")!;
    expect(address.clipped).toBe(false);
    if (width < 560) {
      const custom = app.layout("id:plugins-registry")!;
      const input = app.layout("id:plugins-install-spec")!;
      expect(custom.y).toBeGreaterThanOrEqual(input.y + input.height + 8);
      expect(address.width).toBe(input.width);
    }
    await app.press("id:plugins-registry");
    await app.press("text:Official npm registry");
    await app.press("id:plugins-install-run");
    await app.waitFor("text:Cannot verify package or version. Nothing was installed.");
    expect(app.shows("text:Unexpected install target")).toBe(false);
    await app.press("id:plugins-registry");
    await app.press("text:Mainland China mirror");
    await app.press("id:plugins-install-run");
    await app.waitFor("text:Installed");
    await app.waitFor("text:example@1.2.3");
    expect(app.shows("id:plugins-install-run")).toBe(false);
    expect(app.shows("text:https://registry.npmmirror.com/")).toBe(false);
    expect(app.shows("text:Edit")).toBe(false);
    await app.press("text:Close");
    await app.waitFor("text:example@1.2.3", { state: "gone" });
  });
}

for (const [width, platform, colorScheme] of [
  [390, "windows", "dark"],
  [1200, "windows", "light"],
  [360, "android", "light"],
] as const)
  test(`plugin settings ${width}: manage, configure and clear`, async () => {
    const app = await open("./plugin-settings.fixture.tsx", {
      platform,
      colorScheme,
      width,
      height: 820,
      reducedMotion: true,
    });
    await app.waitFor("text:Not configured");
    const item = app.layout("id:plugin-item-test-config")!;
    const chip = app.layout("id:plugin-settings-test-config")!;
    expect(chip.x).toBeGreaterThanOrEqual(item.x + item.width);
    expect(chip.y).toBeGreaterThanOrEqual(item.y);
    expect(chip.y + chip.height).toBeLessThanOrEqual(item.y + item.height);
    const toggle = "id:plugin-enabled-test-config";
    const control = app.layout(toggle)!;
    const menu = app.layout("id:plugin-menu-test-config")!;
    expect(menu.x).toBeGreaterThanOrEqual(control.x + control.width);
    expect(Math.abs(menu.y + menu.height / 2 - control.y - control.height / 2)).toBeLessThan(2);
    expect(app.shows("id:plugin-settings-test-optional")).toBe(false);
    await app.press("id:plugin-item-test-optional");
    await app.waitFor("text:Save test-optional");
    await app.press("id:settings-save");
    await app.waitFor("text:Settings");
    await app.press("id:plugin-settings-test-bundled");
    await app.waitFor("text:Save test-bundled");
    await app.press("id:settings-save");
    await app.press("id:plugin-item-test-bundled");
    expect(app.shows("id:plugin-details-toggle")).toBe(false);
    await app.waitFor("text:Save test-bundled");
    await app.press("id:settings-save");
    await app.press("id:plugin-menu-test-config");
    await app.waitFor("text:Remove");
    expect(app.shows("text:Disable")).toBe(false);
    expect(app.shows("id:settings-save")).toBe(false);
    expect(app.shows("text:View details")).toBe(false);
    await app.keyboard.press("escape");
    expect(app.accessibility(toggle)?.checked).toBe("true");
    await app.press(toggle);
    await app.waitUntil(() => app.accessibility(toggle)?.checked === "false");
    expect(app.shows("id:plugin-item-test-config >> text:Disabled")).toBe(false);
    expect(app.shows("id:plugin-settings-test-config")).toBe(false);
    await app.press(toggle);
    await app.waitFor("id:plugin-settings-test-config");
    expect(app.accessibility(toggle)?.checked).toBe("true");
    await app.press("id:plugin-item-test-config");
    await app.press("id:settings-save");
    await app.waitFor("text:Configured");
    await app.press("id:plugin-settings-test-config");
    await app.press("id:settings-save");
    await app.waitFor("text:Not configured");
    await app.press("id:plugins-tab-installed");
    const shipped = "id:plugin-enabled-test-optional";
    await app.press(shipped);
    await app.waitUntil(() => app.accessibility(shipped)?.checked === "false");
    expect(app.shows("id:plugin-install-test-optional")).toBe(false);
    await app.press(shipped);
    await app.waitUntil(() => app.accessibility(shipped)?.checked === "true");
  });

test("plugin folder selection is separate from npm and Git input", async () => {
  const app = await open("./plugin-settings.fixture.tsx", {
    platform: "android",
    width: 390,
    height: 820,
    reducedMotion: true,
  });
  await app.press("id:plugins-manual-install");
  await app.type("id:plugins-install-spec", "/packages");
  await app.press("id:plugins-install-run");
  await app.waitFor("text:Use the folder picker to choose a plugin folder.");
  await app.press("id:plugins-install-folder");
  await app.waitFor("id:file-picker-choose");
  await app.press("id:file-picker-choose");
  await app.waitFor("label:/packages");
  expect(app.shows("id:plugins-install-spec")).toBe(false);
  await app.press("label:Clear");
  await app.waitFor("id:plugins-install-spec");
  expect(app.value("id:plugins-install-spec")).toBe("");
});

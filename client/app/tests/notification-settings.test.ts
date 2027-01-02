import { expect, open, test } from "nsh/test";

for (const [platform, width, colorScheme] of [
  ["windows", 1280, "light"],
  ["macos", 480, "dark"],
  ["android", 390, "light"],
  ["ios", 390, "dark"],
] as const) {
  test(platform + " notification preferences persist independently across reentry", async () => {
    const app = await open("./detail-panel.fixture.tsx", {
      platform,
      width,
      colorScheme,
      height: 970,
      reducedMotion: true,
      host: { params: { execution: true } },
    });
    await app.waitFor("id:app-composer-input");
    const enter = async () => {
      if (width < 900) await app.press("id:chat-open-drawer");
      await app.press("id:app-nav-settings");
      if (width < 900) await app.press("id:settings-entry-display");
      await app.waitFor("id:app-settings-display-page");
    };
    await enter();
    const done = "role:switch[Conversation completion]";
    const approval = "role:switch[Permission requests]";
    const types = "id:notification-types";
    const preview = "role:switch[Message previews]";
    expect(app.shows(done)).toBe(false);
    expect(app.accessibility(preview)?.checked).toBe("false");
    await app.press(preview);
    await app.press(types);
    expect(app.accessibility(done)?.checked).toBe("true");
    expect(app.accessibility(preview)?.checked).toBe("true");
    expect(app.shows("role:switch[Live Activities]")).toBe(
      platform === "android" || platform === "ios",
    );
    await app.press(done);
    await app.press(approval);
    await app.press(approval);
    expect(app.accessibility(types)?.expanded).toBe(true);
    await app.press(types);
    expect(app.shows(approval)).toBe(false);
    if (width < 900) {
      await app.press("id:compact-page-back");
      await app.type("id:settings-search", "Permission requests");
      await app.press("id:settings-entry-display");
    } else {
      await app.press("id:settings-back-to-app");
      await enter();
    }
    expect(app.accessibility(preview)?.checked).toBe("true");
    await app.press(types);
    expect(app.accessibility(done)?.checked).toBe("false");
    expect(app.accessibility(approval)?.checked).toBe("true");
  });
}

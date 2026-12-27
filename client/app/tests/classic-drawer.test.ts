import { expect, open, test } from "nsh/test";

for (const options of [
  { platform: "android", colorScheme: "light", width: 390, height: 844, safeArea: { top: 52, bottom: 24, left: 0 } },
  { platform: "ios", colorScheme: "dark", width: 393, height: 852, safeArea: { top: 59, bottom: 34, left: 0 } },
  { platform: "android", colorScheme: "dark", width: 844, height: 390, safeArea: { top: 24, bottom: 12, left: 48 } },
  { platform: "ios", colorScheme: "light", width: 568, height: 320, safeArea: { top: 0, bottom: 21, left: 44 } },
  { platform: "windows", colorScheme: "light", width: 360, height: 780, safeArea: { top: 0, bottom: 0, left: 0 } },
] as const) {
  test(`classic drawer: one set of safe insets on ${options.platform} ${options.width}`, async () => {
    const app = await open("./detail-panel.fixture.tsx", { ...options, reducedMotion: true });
    await app.waitFor("id:chat-open-drawer");
    await app.press("id:chat-open-drawer");
    await app.waitFor("id:app-nav-devices");
    const header = app.layout("id:mode-switch") ?? app.layout("id:app-nav-chats")!;
    const device = app.layout("id:app-nav-devices")!;
    const { safeArea, height, width, platform } = options;
    const expectedWidth = Math.min(340, platform === "windows" ? width - 44 : width * 0.85);
    // The drawer content excludes the gallery sheet's one-point border.
    expect(app.layout("id:app-mobile-drawer")!.width).toBe(Math.round(expectedWidth) - 1);
    // Gallery side sheet: 16pt inside the safe area. Header and footer own only their 4pt/8pt padding.
    expect([header.y, height - device.y - device.height, header.x]).toEqual([
      safeArea.top + 16 + 4, safeArea.bottom + 16 + 8, safeArea.left + 10,
    ]);
    if (width > height) {
      expect(app.layout("id:workspace-tree")!.height >= 2 * 44).toBe(true);
      await app.press("id:app-search-toggle");
      await app.waitFor("id:app-session-search");
      await app.setKeyboardHeight(172);
      const footer = app.layout("id:app-nav-devices")!;
      expect(app.layout("id:app-session-search")!.clipped).toBe(false);
      expect(footer.y + footer.height).toBe(height - 172 - 16 - 8);
      await app.setKeyboardHeight(0);
      await app.press("id:app-search-close");
      await app.scroll("id:classic-navigation", 500);
      await app.press("id:app-nav-plugins");
      await app.waitFor("id:plugins-page");
    }
  });
}

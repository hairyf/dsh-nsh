import { expect, open, test } from "nsh/test";

for (const platform of ["windows", "macos", "linux"] as const) {
  test(`desktop zoom on ${platform} scales the whole layout while editing and in settings`, async () => {
    const app = await open("./detail-panel.fixture.tsx", {
      platform,
      width: 1240,
      height: 810,
      reducedMotion: true,
    });
    const input = "id:app-composer-input";
    const width = () => app.layout("id:app-root")!.width;
    await app.waitFor(input);
    await app.type(input, "unsent");
    const initial = width();
    const modifier = platform === "macos" ? "cmd" : "ctrl";
    await app.keyboard.press(modifier + "+plus");
    expect(Math.abs(width() - initial / 1.1)).toBeLessThan(1);
    await app.keyboard.press(modifier + "+shift+plus");
    expect(Math.abs(width() - initial / 1.2)).toBeLessThan(1);
    await app.keyboard.press(modifier + "+minus");
    await app.keyboard.press("ctrl+minus");
    expect(width()).toBe(initial);
    await app.keyboard.press("ctrl+minus");
    expect(width()).toBeGreaterThan(initial);
    await app.keyboard.press(modifier + "+0");
    expect(width()).toBe(initial);
    expect(app.value(input)).toBe("unsent");
    await app.press("id:app-nav-settings");
    await app.press("id:settings-nav-about");
    await app.keyboard.press("ctrl+plus");
    await app.setViewport(960, 810);
    await app.waitFor("id:compact-page-back");
    await app.press("text:Credits");
    await app.waitFor("id:app-about-credits-page");
    await app.keyboard.press("ctrl+0");
    await app.waitFor("id:about-back");
    await app.press("id:about-back");
    await app.waitFor("id:settings-app-update");
  });
}

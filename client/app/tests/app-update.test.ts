import { expect, open, test } from "nsh/test";

for (const platform of ["windows", "macos", "android", "ios"] as const) {
  test(`app update actions on ${platform}`, async () => {
    const desktop = platform === "windows" || platform === "macos";
    const width = platform === "windows" ? 960 : 360;
    const app = await open("./app-update.fixture.tsx", {
      platform,
      width,
      height: 680,
      reducedMotion: true,
      colorScheme: platform === "windows" || platform === "ios" ? "dark" : "light",
    });
    const action = desktop ? "id:app-update" : "id:settings-app-update";
    expect(app.shows(action)).toBe(!desktop);
    await app.press(desktop ? "id:check" : action);
    await app.waitFor("text:更新");
    const bounds = app.layout(action)!;
    expect(bounds.x).toBeGreaterThan(width / 2);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await app.press(action);
    if (platform === "ios") {
      await app.waitFor("text:https://example.com/app");
      return;
    }
    await app.waitFor("text:47%");
    await app.press("id:finish");
    await app.waitFor("text:重试");
    await app.press(action);
    await app.waitFor("text:47%");
    await app.press("id:finish");
    await app.waitFor(desktop ? "text:重新启动" : "text:安装");
    await app.press(action);
    await app.waitFor("text:installed");
  });
}

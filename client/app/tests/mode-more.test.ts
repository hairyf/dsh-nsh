import { expect, open, test } from "nsh/test";

for (const platform of ["windows", "android"] as const) {
  test(platform + ": extra mode registrations stay reachable without intercepting the direct action", async () => {
    const app = await open("./mode-more.fixture.tsx", { platform, width: 500, height: 640, reducedMotion: true });
    await app.waitFor("text:Go to Alpha");
    await app.press("id:mode-switch");
    await app.waitFor("text:Current: Alpha");
    expect(app.shows("id:mode-Beta")).toBe(false);
    await app.press("id:mode-more");
    await app.press("id:mode-Beta");
    await app.waitFor("text:Current: Beta");
    expect(app.texts("id:mode-switch")).toEqual(["Back to Classic"]);
    await app.press("id:mode-switch");
    await app.waitFor("text:Current: classic");
    await app.waitFor("id:mode-icon-Alpha");
  });
}

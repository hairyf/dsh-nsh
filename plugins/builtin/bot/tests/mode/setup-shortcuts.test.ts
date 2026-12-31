import { expect, open, test } from "nsh/test";

for (const platform of ["android", "ios"] as const) {
  test(`${platform}: a reopened setup guide suspends mode shortcuts until returning to the conversation`, async () => {
    const app = await open("../sidebar/sidebar-header.fixture.tsx", {
      platform, width: 390, height: 844, reducedMotion: true, storage: { "app.mode": "ds-bot" },
    });
    await app.waitFor("id:bot-row-bot:a");
    await app.press("id:bot-row-bot:a");
    await app.waitFor("text:Hello Atlas");
    await app.press("id:bot-back");
    await app.press("id:app-nav-devices");
    await app.press("id:host-reopen-onboarding");
    const back = "id:onboarding-back-to-app", search = "id:bot-search";
    await app.waitFor(back);
    await app.keyboard.press("mod+k");
    expect(app.shows(search)).toBe(false);
    expect(app.shows(back)).toBe(true);
    if (platform === "android") await app.back();
    else await app.keyboard.press("escape");
    expect(app.shows(back)).toBe(false);
    expect(app.shows(search)).toBe(false);
    await app.waitFor("text:Hello Atlas");
    await app.keyboard.press("mod+k");
    await app.waitFor(search);
  });
}

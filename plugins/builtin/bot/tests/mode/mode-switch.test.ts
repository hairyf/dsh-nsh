import { expect, open, test } from "nsh/test";

const toggle = "id:mode-switch";

test("desktop keeps the branded mode switch on a classic sidebar page and restores the page", async () => {
  const app = await open("../sidebar/sidebar-header.fixture.tsx", {
    platform: "windows", width: 1280, height: 840, reducedMotion: true,
  });
  await app.waitFor("id:app-nav-schedules");
  await app.press("id:app-nav-schedules");
  await app.waitFor("id:schedules-list-pane");
  await app.waitFor("id:desktop-mode-switch >> id:mode-icon-classic");
  expect(app.shows("id:dsh-nsh-sidebar >> id:mode-switch")).toBe(false);
  await app.press("id:mode-more");
  await app.press("id:mode-ds-bot");
  await app.waitFor("id:desktop-mode-switch >> id:bot-mode-mark");
  await app.press(toggle);
  await app.waitFor("id:schedules-list-pane");
  expect(app.shows("id:desktop-mode-switch >> id:mode-icon-classic")).toBe(true);
});

for (const [platform, width, height, zh] of [
  ["windows", 1280, 840, true], ["windows", 500, 840, false],
  ["android", 840, 390, true], ["ios", 390, 844, false],
] as const) {
  test(`${platform} ${width}: one target, one click each way and a distinct brand`, async () => {
    const app = await open("./mode.fixture.tsx", {
      platform, width, height, colorScheme: zh ? "dark" : "light", reducedMotion: true,
    });
    if (zh) await app.press("id:zh");
    await app.press("id:connect");
    await app.press("id:ready");
    await app.waitFor("id:app-composer-input");
    await app.type("id:app-composer-input", "draft preserved");
    await app.press("id:enable-mode");
    // The drawer uses window coordinates. Give the shell the full viewport before measuring it.
    await app.press("id:hide-controls");
    if (width !== 1280) await app.press("id:chat-open-drawer");
    const roundTrip = async (rail: boolean) => {
      if (rail) await app.press("id:desktop-fold");
      for (const bot of [true, false]) {
        const text = bot ? (zh ? "前往 DS Bot" : "Go to DS Bot") : (zh ? "回到经典模式" : "Back to Classic");
        const chip = width === 1280;
        const showBot = chip ? !bot : bot;
        const mark = showBot ? "id:mode-icon-ds-bot" : "id:mode-icon-classic";
        await app.waitFor(mark);
        expect(app.accessibility(toggle)?.label).toBe(text);
        expect(app.shows("id:bot-mode-mark")).toBe(showBot);
        expect(app.shows("id:mode-more")).toBe(chip);
        expect(app.shows("id:desktop-mode-switch")).toBe(chip);
        expect(app.shows("id:mode-chevron")).toBe(!rail && !chip);
        if (chip) {
          expect(app.count(toggle)).toBe(1);
          expect(app.texts(toggle)).toEqual([bot ? (zh ? "经典模式" : "Classic") : "DS Bot"]);
          expect(app.shows("id:dsh-nsh-sidebar >> id:mode-switch")).toBe(false);
          const fold = app.layout("id:desktop-fold")!;
          const button = app.layout(toggle)!;
          const search = app.layout("id:desktop-title-search")!;
          expect(button.x - fold.x - fold.width).toBe(4);
          expect(button.y + button.height / 2).toBe(fold.y + fold.height / 2);
          expect(button.x + button.width < search.x && !button.clipped).toBe(true);
        } else {
          expect(app.texts(toggle)).toEqual([text]);
          const row = app.layout(toggle)!;
          const icon = app.layout(mark)!;
          const title = app.layout(`${toggle} >> text:${text}`)!;
          const arrow = app.layout("id:mode-chevron")!;
          expect(icon.width > 0 && icon.x + icon.width <= title.x).toBe(true);
          expect(title.x + title.width <= arrow.x && !title.clipped).toBe(true);
          expect(Math.abs(row.x + row.width - arrow.x - arrow.width - 9) <= 1).toBe(true);
        }
        await app.press(toggle);
        await app.waitFor(bot ? "id:ds-bot-root" : "id:app-composer-input");
        expect(app.storage()["app.mode"]).toBe(bot ? "ds-bot" : "classic");
      }
    };
    await roundTrip(false);
    if (width === 1280) await roundTrip(true);
    expect(app.value("id:app-composer-input")).toBe("draft preserved");
  });
}

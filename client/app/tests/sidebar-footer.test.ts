import { expect, open, test } from "nsh/test";

const more = "id:app-nav-more";
const alpha = "id:app-nav-plugin-alpha";
const beta = "id:app-nav-plugin-beta";
const schedules = "id:app-nav-schedules";
const settings = "id:app-nav-settings";

for (const [platform, rail, width] of [["windows", false, 232], ["windows", true, 360], ["android", false, 292], ["ios", false, 320]] as const) {
  test("sidebar footer keeps two shortcuts and groups three on " + platform + " " + width, async () => {
    const app = await open("./sidebar-footer.fixture.tsx", {
      platform, width, height: 720, reducedMotion: true, host: { params: { rail } },
    });
    const checkOrder = (first: string) => {
      let previous = app.layout("id:app-nav-devices")!;
      for (const id of [first, schedules, settings]) {
        const button = app.layout(id)!;
        expect(button.clipped).toBe(false);
        expect(rail ? button.y - previous.y - previous.height : button.x - previous.x - previous.width).toBe(4);
        previous = button;
      }
    };
    await app.waitFor(alpha);
    expect(app.shows(more)).toBe(false);
    checkOrder(alpha);
    await app.press(alpha);
    await app.waitFor("text:plugin:alpha");
    await app.press("id:toggle-plugin");
    await app.waitFor(more);
    expect(app.shows(alpha)).toBe(false);
    expect(app.shows(beta)).toBe(false);
    expect(app.accessibility(more)?.selected).toBe(true);
    checkOrder(more);
    await app.press(more);
    await app.waitFor(beta);
    expect(app.shows(alpha)).toBe(true);
    await app.press(beta);
    await app.waitFor("text:plugin:beta");
    await app.waitFor(beta, { state: "gone" });
    await app.press(schedules);
    await app.waitFor("text:schedules");
    expect(app.accessibility(more)?.selected).toBe(false);
    await app.press(settings);
    await app.waitFor("text:settings");
    await app.press("id:toggle-plugin");
    await app.waitFor(alpha);
    expect(app.shows(more)).toBe(false);
    checkOrder(alpha);
  });
}

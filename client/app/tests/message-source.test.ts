import { expect, open, test } from "nsh/test";

for (const [platform, width, colorScheme] of [
  ["windows", 1200, "light"], ["windows", 480, "dark"], ["android", 390, "dark"],
] as const) {
  test(`independent message rows: layout, updates and fallback (${platform} ${width})`, async () => {
    const app = await open("./message-source.fixture.tsx", { platform, width, height: 720, colorScheme, reducedMotion: true });
    await app.waitFor("text:custom-original");
    const list = app.layout("id:app-message-list")!;
    const row = app.layout("id:custom")!;
    expect(row.width).toBe(list.width);
    expect(row.y - list.y).toBe(12);
    expect(app.shows("text:speaker-first")).toBe(false);
    expect(app.shows("text:extra-first")).toBe(false);
    expect(app.shows("id:app-msg-original")).toBe(false);
    expect(app.shows("id:app-msg-standard")).toBe(true);
    expect(app.shows("text:speaker-second")).toBe(true);
    expect(app.shows("text:extra-second")).toBe(true);
    expect(app.shows("text:notice-third")).toBe(true);
    await app.press("id:advance");
    await app.waitFor("text:custom-updated");
    await app.press("id:advance");
    await app.waitFor("text:notice-first");
    expect(app.shows("id:custom")).toBe(false);
    expect(app.shows("text:speaker-first")).toBe(true);
    expect(app.shows("text:extra-first")).toBe(true);
  });
}

test("independent rows: reveal a recycled row and jump back to the latest notice", async () => {
  const app = await open("./message-source.fixture.tsx", { platform: "windows", width: 600, height: 480, reducedMotion: true });
  await app.waitFor("id:custom");
  await app.press("id:append");
  await app.waitFor("text:notice-later-39");
  expect(app.shows("id:custom")).toBe(false);
  await app.press("id:reveal");
  await app.waitFor("text:custom-original");
  await app.waitFor("id:app-jump-latest");
  await app.press("id:app-jump-latest >> role:button");
  await app.waitFor("text:notice-later-39");
});

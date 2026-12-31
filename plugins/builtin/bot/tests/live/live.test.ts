import { expect, open, test } from "nsh/test";
const fixture = "./live.fixture.tsx";
for (const view of [
  { width: 1456, height: 1080, platform: "windows", colorScheme: "dark" },
  { width: 440, height: 840, platform: "windows", colorScheme: "light" },
  { width: 390, height: 844, platform: "android", colorScheme: "light" },
  { width: 390, height: 844, platform: "ios", colorScheme: "dark" },
] as const) {
  test(
    "Live voice keeps captions separate until added to the draft on " +
      view.platform +
      " " +
      view.width,
    async () => {
      const gemini = view.colorScheme === "light";
      const app = await open(fixture, {
        ...view,
        host: { params: { engine: gemini ? "gemini" : "openai" } },
      });
      const surface = app.layout("id:bot-composer-surface")!;
      const entry = app.layout("id:bot-live-voice")!;
      expect(entry.y >= surface.y && entry.y + entry.height <= surface.y + surface.height).toBe(
        true,
      );
      expect(entry.x > surface.x + surface.width / 2 && !entry.clipped).toBe(true);
      expect(app.shows("id:bot-live-bar")).toBe(false);
      expect(app.shows("id:bot-send")).toBe(false);
      await app.type("id:bot-input", "a");
      expect(app.shows("id:bot-live-voice")).toBe(false);
      expect(app.layout("id:bot-send")?.x).toBe(entry.x);
      await app.keyboard.press("backspace");
      await app.press("id:bot-live-voice");
      await app.waitFor(gemini ? "text:gemini/Aoede/first" : "text:openai/verse/first");
      const title = app.layout("id:bot-details")!;
      const bar = app.layout("id:bot-live-bar")!;
      expect(bar.y >= title.y + title.height && bar.y < title.y + title.height + 24).toBe(true);
      expect(bar.clipped).toBe(false);
      if (view.platform === "windows") {
        const hover = "id:bot-live-hover";
        const mute = app.layout("id:bot-live-mute")!;
        expect(bar.x + bar.width <= mute.x).toBe(true);
        await app.hover("id:bot-live-bar");
        expect(app.viewStyle(hover)?.cornerRadii).toEqual([12, 12, 12, 12]);
        expect(app.viewStyle(hover)?.opacity).toBe(1);
        await app.hover("id:bot-live-mute");
        expect(app.viewStyle(hover)?.opacity).toBe(0);
        expect(app.layout("id:bot-live-bar")).toEqual(bar);
      }
      expect(app.shows("id:bot-live-append")).toBe(false);
      await app.press("id:bot-live-bar");
      await app.waitFor("id:bot-live-append");
      expect(app.value("id:bot-input")).toBe("");
      await app.press("id:bot-live-bar");
      expect(app.shows("id:bot-live-append")).toBe(false);
      expect(app.shows("text:stopped")).toBe(false);
      await app.press("id:bot-live-bar");
      expect(app.layout("id:bot-live-end")?.clipped).toBe(false);
      await app.press("id:bot-live-append");
      expect(app.value("id:bot-input")).toBe("spoken");
      expect(app.shows("id:bot-live-append")).toBe(false);
      await app.press("id:bot-live-mute");
      await app.waitFor("text:mute");
      await app.press(gemini ? "id:swap" : "id:bot-live-end");
      await app.waitFor("text:stopped");
      expect(app.shows("id:bot-live-end")).toBe(false);
    },
  );
}
for (const [engine, id] of [
  ["gemini", "google"],
  ["openai", "openai"],
]) {
  test("Live voice opens settings for " + id, async () => {
    const app = await open(fixture, {
      platform: "android",
      width: 390,
      height: 840,
      host: { params: { engine, noKey: true } },
    });
    await app.press("id:bot-live-voice");
    await app.waitFor("id:bot-live-configure");
    expect(app.shows("id:bot-live-start")).toBe(false);
    await app.press("id:bot-live-configure");
    await app.waitFor("text:provider:" + id);
  });
}

test("Live voice respects denied microphone permission and permits retry", async () => {
  const app = await open(fixture, { platform: "ios", host: { params: { denied: true } } });
  await app.press("id:bot-live-voice");
  await app.waitFor("text:Retry");
  expect(app.shows("text:none")).toBe(true);
});
test("Live voice requires server relay and links to settings", async () => {
  const app = await open(fixture, { platform: "windows", host: { params: { noRelay: true } } });
  await app.press("id:bot-live-voice");
  await app.waitFor("id:bot-live-settings");
  expect(app.shows("id:bot-live-start")).toBe(false);
  await app.press("id:bot-live-settings");
  await app.waitFor("text:plugin:ds-bot:live");
});
test("Standard voice reuses the selected speech provider and keeps dictation in the draft", async () => {
  const app = await open(fixture, { platform: "windows", host: { params: { engine: "cascade" } } });
  await app.press("id:bot-live-voice");
  await app.waitFor("text:host-local");
  await app.press("id:bot-live-bar");
  await app.waitFor("id:bot-live-finish");
  await app.press("id:bot-live-finish");
  await app.waitFor("id:bot-live-listen");
  expect(app.value("id:bot-input")).toBe("dictation");
  await app.press("id:bot-live-end");
});

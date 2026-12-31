import { expect, open, test } from "nsh/test";
const fixture = "./intent.fixture.tsx";
for (const viewport of [
  { width: 1456, height: 1080, platform: "windows", colorScheme: "dark" },
  { width: 440, height: 840, platform: "windows", colorScheme: "light" },
  { width: 390, height: 844, platform: "android", colorScheme: "light" },
  { width: 390, height: 844, platform: "ios", colorScheme: "dark" },
] as const) {
  test(
    "Bot settings proposals require confirmation and support retry and undo on " +
      viewport.platform +
      " " +
      viewport.width,
    async () => {
      const app = await open(fixture, { ...viewport, host: { params: { fail: true } } });
      await app.waitFor("id:bot-intent-ask");
      await app.type("id:bot-intent-input", "pin notes and disable recall");
      await app.press("id:bot-intent-ask");
      await app.waitFor("text:Apply 2");
      expect(app.shows("text:A/none/false")).toBe(true);
      expect(app.layout("id:bot-intent-save")?.clipped).toBe(false);
      await app.press("id:bot-intent-save");
      await app.waitFor("text:A/none/true");
      await app.waitFor("text:Apply 1");
      await app.press("id:bot-intent-save");
      await app.waitFor("text:A/false/true");
      await app.press("id:bot-intent-undo");
      await app.waitFor("text:A/true/false");
    },
  );
}
test("Bot settings discard a proposal after a device change and route credentials to Providers", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 810,
    platform: "windows",
    host: { params: { delay: true } },
  });
  await app.waitFor("id:bot-intent-ask");
  await app.type("id:bot-intent-input", "turn off recall");
  await app.press("id:bot-intent-ask");
  await app.waitFor("text:Thinking…");
  await app.press("id:swap");
  await app.press("id:deliver");
  await app.waitFor("text:B/none/false");
  expect(app.shows("id:bot-intent-save")).toBe(false);
  expect(app.value("id:bot-intent-input")).toBe("");
  await app.type("id:bot-intent-input", "password=example");
  await app.waitFor("text:Remove any keys or passwords.");
  await app.press("id:bot-intent-providers");
  await app.waitFor("text:providers");
});

test("Canceling a request discards late suggestions", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 810,
    platform: "windows",
    host: { params: { delay: true } },
  });
  await app.waitFor("id:bot-intent-ask");
  await app.type("id:bot-intent-input", "disable recall");
  await app.press("id:bot-intent-ask");
  await app.waitFor("text:Thinking…");
  await app.press("id:bot-intent-cancel");
  await app.press("id:deliver");
  await app.waitFor("text:Suggest changes");
  expect(app.value("id:bot-intent-input")).toBe("");
  expect(app.shows("id:bot-intent-save")).toBe(false);
});

test("Removing an extension invalidates the plan while preserving the current device's query", async () => {
  const app = await open(fixture, { width: 800, height: 810, platform: "windows" });
  await app.waitFor("id:bot-intent-ask");
  await app.type("id:bot-intent-input", "pin notes");
  await app.press("id:bot-intent-ask");
  await app.waitFor("text:Apply 2");
  await app.press("id:same-device");
  expect(app.shows("text:Apply 2")).toBe(true);
  await app.press("id:unregister");
  await app.waitFor("id:bot-intent-ask");
  expect(app.value("id:bot-intent-input")).toBe("pin notes");
  expect(app.shows("id:bot-intent-save")).toBe(false);
  await app.press("id:bot-intent-ask");
  await app.waitFor("text:Apply 1");
  await app.press("id:bot-intent-save");
  await app.waitFor("text:A/false/false");
});

test("A group name on a phone can be edited before confirmation and restored", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "ios",
    colorScheme: "light",
    host: { params: { room: true } },
  });
  await app.waitFor("id:bot-intent-ask");
  await app.type("id:bot-intent-input", "rename group");
  await app.press("id:bot-intent-ask");
  await app.waitFor("text:Apply 1");
  const edit = "id:bot-intent-edit-room:studio:name";
  expect(app.value(edit)).toBe("Studio");
  await app.type(edit, "News");
  const next = app.value(edit);
  expect(next).toContain("News");
  expect(app.shows("text:A/none/false")).toBe(true);
  await app.press("id:bot-intent-save");
  await app.waitFor("text:A/" + next + "/false");
  await app.press("id:bot-intent-undo");
  await app.waitFor("text:A/Editors/false");
});

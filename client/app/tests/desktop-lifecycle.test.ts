import { expect, open, test } from "nsh/test";

const fixture = "./detail-panel.fixture.tsx";
const desktop = { platform: "windows", width: 1250, height: 1000, reducedMotion: true } as const;

test("sleep inhibition follows active tasks and releases on completion and opt-out", async () => {
  const app = await open("./power-preference.fixture.tsx", desktop);
  await app.press("text:Task");
  expect(app.shows("text:Calls on")).toBe(false);
  await app.press("text:Preference");
  await app.waitFor("text:Calls on");
  await app.press("text:Background");
  await app.press("text:Task");
  expect(app.shows("text:Calls on")).toBe(true);
  await app.press("text:Background");
  await app.waitFor("text:Calls on,off");
  await app.press("text:Task");
  await app.press("text:Preference");
  await app.waitFor("text:Calls on,off,on,off");
});

test("desktop close confirmation supports cancel and re-entry", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:app-composer-input");
  await app.press("id:app-nav-settings");
  await app.waitFor("id:settings-choice-close");
  await app.press("id:settings-choice-close");
  await app.press("id:close-ask");
  await app.waitFor("id:settings-choice-close >> text:Ask every time");
  await app.window("main").pressClose();
  await app.waitFor("text:Close DeepSeek Harness");
  await app.press("text:Cancel");
  await app.waitFor("text:Close DeepSeek Harness", { state: "gone" });
  expect(app.window("main").state()?.visible).toBe(true);
  await app.window("main").pressClose();
  await app.waitFor("text:Close DeepSeek Harness");
  await app.press("text:Minimize to tray");
  await app.waitUntil(() => app.window("main").state()?.visible === false);
});

test("desktop close hides the window without quitting by default", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:app-composer-input");
  await app.window("main").pressClose();
  await app.waitUntil(() => app.window("main").state()?.visible === false);
});

test("compact desktop exposes power preferences and the shared content width", async () => {
  const app = await open(fixture, { ...desktop, width: 430, colorScheme: "dark" });
  await app.waitFor("id:chat-open-drawer");
  await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-settings");
  await app.press("id:settings-entry-display");
  const awake = "role:switch[Keep the computer awake]";
  await app.waitFor(awake);
  expect(app.accessibility(awake)?.checked).toBe("false");
  await app.press(awake);
  expect(app.accessibility(awake)?.checked).toBe("true");
  await app.press("id:compact-page-back");
  await app.press("id:settings-entry-appearance");
  await app.waitFor("id:settings-content-width");
  expect(app.layout("id:settings-content-width")?.clipped).toBe(false);
  expect(app.enabled("id:settings-content-width-reset")).toBe(false);
  await app.waitFor("id:font-level-select");
  await app.type("id:font-size-preview", "Aa 字号");
  await app.press("id:font-level-select");
  await app.press("id:font-level-large");
  await app.waitFor("text:16px · Base size on this device");
  expect(app.value("id:font-size-preview")).toBe("Aa 字号");
  expect(app.layout("id:font-level-select")?.clipped).toBe(false);
  await app.press("id:font-size-reset");
  await app.waitFor("text:14px · Base size on this device");
  expect(app.enabled("id:font-size-reset")).toBe(false);
});

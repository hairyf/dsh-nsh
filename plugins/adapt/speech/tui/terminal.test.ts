import { expect, open, test, type App } from "nsh/test";

const input = "id:tui-composer-input";
const mic = "id:tui-composer-dictate";
const fixture = "./terminal.fixture.tsx";
const size = { width: 80 * 8, height: 28 * 16 };

async function transcribe(app: App) {
  await app.waitFor("label:Test ASR local recognition");
  await app.press(mic);
  await app.waitFor("text:■  19%");
  await app.press(mic);
  await app.waitFor("text:… ×");
}

test("terminal voice appends to the current draft without replacing a selection or sending", async () => {
  const app = await open(fixture, size);
  await app.waitFor(input);
  await app.type(input, "keep");
  await app.keyboard.press("left");
  await transcribe(app);
  await app.keyboard.press("enter");
  await app.press("id:finish");
  await app.waitUntil(() => app.value(input) === "keep spoken");
  expect(app.shows("text:Start 1 Cancel 0 Sent false")).toBe(true);
});

test("terminal voice cancels on Escape, provider change, switch and disable", async () => {
  const app = await open(fixture, { ...size, colorScheme: "dark" });
  await app.waitFor(input);
  await app.type(input, "keep");
  await transcribe(app);
  await app.keyboard.press("escape");
  await app.waitFor("text:Start 1 Cancel 1 Sent false");
  await app.press("id:finish");
  expect(app.value(input)).toBe("keep");
  await transcribe(app);
  await app.press("id:cloud");
  await app.waitFor("text:Start 2 Cancel 2 Sent false");
  await app.waitFor("text:Cloud mic");
  await app.press("id:finish");
  expect(app.value(input)).toBe("keep");
  await app.press("id:local");
  await transcribe(app);
  await app.press("id:switch");
  await app.waitFor("text:Start 3 Cancel 3 Sent false");
  await app.press("id:finish");
  expect(app.value(input)).toBe("");
  await transcribe(app);
  await app.press("id:disable");
  await app.waitFor("text:Start 4 Cancel 4 Sent false");
  await app.press("id:finish");
  expect(app.value(input)).toBe("");
  expect(app.shows(mic)).toBe(false);
});

test("terminal voice separates microphone, configuration and host failures; no unrequested recording", async () => {
  const app = await open(fixture, size);
  await app.waitFor("label:Test ASR local recognition");
  for (const [id, starts] of [
    ["denied", "Check the default microphone"],
    ["setup", "Set up a recognizer"],
    ["offline", "Voice check failed"],
  ]) {
    await app.press("id:" + id);
    await app.waitFor("text:Check mic");
    await app.press(mic);
    await app.waitUntil(() => app.texts().some((text) => text.startsWith(starts)));
    expect(app.shows("text:Start 0 Cancel 0 Sent false")).toBe(true);
  }
  await app.press("id:local");
  await app.waitFor("label:Test ASR local recognition");
  await app.press(mic);
  await app.waitFor("text:■  19%");
  await app.press("id:tui-composer-voice-cancel");
  await app.waitFor("text:Start 1 Cancel 1 Sent false");
});

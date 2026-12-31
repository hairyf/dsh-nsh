import { expect, open, test } from "nsh/test";

const path = "./composer.fixture.tsx";
const desktop = { platform: "windows", width: 1500, height: 940, reducedMotion: true } as const;
const mic = "id:bot-voice-input",
  input = "id:bot-input",
  cancel = "id:bot-voice-cancel";
type App = Awaited<ReturnType<typeof open>>;
async function chat(app: App) {
  await app.waitFor("id:bot-row-bot:a");
  await app.press("id:bot-row-bot:a");
  await app.waitFor(mic);
}
async function transcribe(app: App, button = mic) {
  await app.press(button);
  await app.waitFor("label:Stop and transcribe");
  await app.press(button);
  await app.waitFor("text:Transcribing…");
}
for (const [platform, width, colorScheme] of [
  ["android", 390, "dark"],
  ["windows", 480, "light"],
  ["windows", 1420, "dark"],
] as const)
  test(`${platform} ${width}: voice input preserves pending edits and only sends on request`, async () => {
    const app = await open(path, { ...desktop, platform, width, colorScheme });
    await chat(app);
    const record = app.layout(mic)!,
      voice = app.layout("id:bot-live-voice")!;
    expect(!record.clipped && record.x + record.width <= voice.x).toBe(true);
    await app.type(input, "draft");
    expect(app.shows("id:bot-live-voice")).toBe(false);
    expect(app.layout("id:bot-send")?.x).toBe(voice.x);
    await app.press(mic);
    await app.waitFor("text:Cancel 0 Finish 0 Meter true");
    expect(app.shows("id:bot-composer-plus")).toBe(false);
    await app.press(cancel);
    await app.waitFor("text:Cancel 1 Finish 0 Meter true");
    expect(app.value(input)).toBe("draft");
    await transcribe(app);
    await app.type(input, " added");
    await app.press("id:finish");
    await app.waitFor(mic);
    expect(app.value(input)).toBe("draft added spoken");
    expect(app.shows("text:Sent none")).toBe(true);
    await app.press("id:bot-send");
    await app.waitFor("text:Sent s:draft added spoken");
    expect(app.value(input)).toBe("");
  });

test("live input checks disable, disconnect, missing permission and unprepared provider", async () => {
  const app = await open(path, desktop);
  await chat(app);
  for (const id of ["disable", "disconnect", "permission", "prepare"]) {
    await app.press("id:" + id);
    await app.waitFor(mic, { state: "gone" });
    await app.press("id:" + id);
    await app.waitFor(mic);
  }
  await app.press("id:deny");
  await app.press(mic);
  await app.waitFor("text:Check microphone access.");
  await app.waitFor(mic, { state: "gone" });
  expect(app.shows("text:Cancel 1 Finish 0 Meter false")).toBe(true);
});

test("group and Agent own their transcripts; stale and failed recognition are discarded", async () => {
  const app = await open(path, desktop);
  await chat(app);
  await transcribe(app);
  await app.press("id:bot-row-room:g");
  await app.waitFor("text:Group answer");
  await app.press("id:finish");
  expect(app.value(input)).toBe("");
  await transcribe(app);
  await app.press("id:finish");
  expect(app.value(input)).toBe("spoken");
  await app.press("id:bot-row-agent:writer");
  await app.waitFor("text:Agent answer");
  await transcribe(app);
  await app.press("id:fail");
  await app.waitFor("text:Transcription failed. Record again.");
  expect(app.value(input)).toBe("");
  await transcribe(app);
  await app.press("id:finish");
  expect(app.value(input)).toBe("spoken");
  await chat(app);
  expect(app.value(input)).toBe("");
  expect(app.shows("text:Sent none")).toBe(true);
});

test("side chat cancels the other microphone, never writes to main or a new side tab", async () => {
  const app = await open(path, desktop);
  await chat(app);
  await app.type(input, "main");
  await app.press("id:bot-details");
  await app.press("id:bot-side-tab-first");
  const side = "id:bot-side-voice-input";
  await app.waitFor(side);
  await app.hover("id:bot-side-bubble-assistant-q");
  await app.press("id:bot-reply-bot-side-bubble-assistant-q");
  await app.waitFor("id:bot-side-quote-0");
  await app.press(mic);
  await transcribe(app, side);
  await app.press("id:finish");
  expect(app.value("id:bot-side-input")).toBe("spoken");
  expect(app.value(input)).toBe("main");
  await transcribe(app, side);
  await app.press("id:bot-side-tab-second");
  expect(app.shows("id:bot-side-quote-0")).toBe(false);
  await app.press("id:finish");
  expect(app.value("id:bot-side-input")).toBe("");
  await app.press("id:bot-side-tab-first");
  expect(app.value("id:bot-side-input")).toBe("spoken");
  expect(app.texts("id:bot-side-quote-0")).toEqual(["Checked"]);
  await app.press("id:bot-side-send");
  await app.waitFor("text:Sent first:> Checked\n\nspoken");
  expect(app.value(input)).toBe("main");
});

test("switching device or mode invalidates late results; classic and child share voice capability only", async () => {
  const app = await open(path, desktop);
  await chat(app);
  await transcribe(app);
  await app.press("id:device");
  await chat(app);
  await app.press("id:finish");
  expect(app.value(input)).toBe("");
  await transcribe(app);
  await app.press("id:mode");
  await app.press("id:finish");
  expect(app.value("id:app-composer-input")).toBe("classic");
  await transcribe(app, "id:side-voice-input");
  await app.press("id:finish");
  expect(app.value("id:side-composer")).toBe("child spoken");
  await transcribe(app, "id:app-voice-input");
  await app.press("id:finish");
  expect(app.value("id:app-composer-input")).toBe("classic spoken");
  await app.press("id:mode");
  await app.waitFor(mic);
  expect(app.value(input)).toBe("");
});

test("quoted messages survive transcription and are included only on send", async () => {
  const app = await open(path, desktop);
  await chat(app);
  const bubble = "id:bot-bubble-reply-0";
  await app.hover(bubble);
  await app.press(bubble + " >> label:Reply");
  await app.waitFor("id:bot-quote-0");
  await transcribe(app);
  await app.press("id:finish");
  expect(app.shows("id:bot-quote-0")).toBe(true);
  expect(app.value(input)).toBe("spoken");
  await app.press("id:bot-send");
  await app.waitFor("text:Sent s:> Hello\n\nspoken");
});

test("a narrow detail panel cancels the covered main editor", async () => {
  const app = await open(path, { ...desktop, width: 500 });
  await chat(app);
  await transcribe(app);
  await app.press("id:bot-details");
  await app.waitFor("text:Cancel 1 Finish 1 Meter true");
  await app.press("id:bot-close-details");
  await app.waitFor(mic);
  await app.press("id:finish");
  expect(app.value(input)).toBe("");
});

test("Escape and plugin deactivation discard in-flight transcription", async () => {
  const app = await open(path, desktop);
  await chat(app);
  await transcribe(app);
  await app.type(input, "keep");
  await app.keyboard.press("Enter");
  expect(app.shows("text:Sent none")).toBe(true);
  await app.keyboard.press("Escape");
  await app.waitFor("text:Cancel 1 Finish 1 Meter true");
  await app.press("id:finish");
  expect(app.value(input)).toBe("keep");
  await transcribe(app);
  await app.press("id:disable");
  await app.waitFor("text:Cancel 2 Finish 2 Meter true");
  await app.press("id:finish");
  expect(app.value(input)).toBe("keep");
  expect(app.shows(mic)).toBe(false);
});

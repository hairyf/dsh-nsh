import { expect, open, test } from "nsh/test";
const fixture = "../fixtures/bot.fixture.tsx";
const input = "id:bot-input";
const file = new URL("./uploads.test.ts", import.meta.url).href;
for (const [platform, width, colorScheme] of [
  ["windows", 1280, "dark"],
  ["windows", 480, "light"],
  ["android", 390, "dark"],
  ["ios", 390, "light"],
] as const) {
  test("Bot stages an attachment only on send on " + platform + " " + width, async () => {
    const app = await open(fixture, {
      platform,
      width,
      height: 840,
      colorScheme,
      reducedMotion: true,
      host: { params: { uploads: true } },
    });
    await app.press("id:bot-row-bot:a");
    await app.waitFor("text:Hello");
    app.onPick(() => [{ name: "note.txt", type: "text/plain", data: new Uint8Array([65]) }]);
    async function attach(target: string) {
      if (platform === "windows") return app.dropFiles(target, [file]);
      await app.press("id:bot-composer-plus");
      await app.press("text:Choose files");
    }
    await attach(input);
    await app.waitFor("id:draft-preview-0");
    expect(app.shows("text:Uploads 0")).toBe(true);
    expect(app.shows("id:bot-live-voice")).toBe(false);
    await app.press("id:draft-remove-0");
    await app.waitFor("id:draft-files", { state: "gone" });
    expect(app.shows("id:bot-live-voice")).toBe(true);
    expect(app.shows("id:bot-send")).toBe(false);
    await attach("id:app-message-list");
    await app.waitFor("id:draft-preview-0");
    await app.press("id:bot-send");
    await app.waitFor("text:Received upload-1");
    expect(app.shows("id:draft-files")).toBe(false);
  });
}
test("Changing devices isolates unsent files and a failed send can retry", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1100,
    height: 840,
    reducedMotion: true,
    host: { params: { uploads: true } },
  });
  await app.press("id:bot-row-bot:a");
  await app.waitFor("text:Hello");
  await app.dropFiles(input, [file]);
  await app.waitFor("id:draft-preview-0");
  await app.press("id:fixture-change-device");
  await app.press("id:bot-row-bot:a");
  await app.waitFor("text:Hello");
  expect(app.shows("id:draft-files")).toBe(false);
  await app.press("id:fixture-change-device");
  await app.waitFor("id:draft-preview-0");
  await app.type(input, "resend");
  await app.press("id:bot-send");
  await app.waitFor("text:Uploads 1");
  expect(app.shows("id:draft-preview-0")).toBe(true);
  await app.press("id:bot-send");
  await app.waitFor("text:Received upload-2");
  expect(app.value(input)).toBe("");
});

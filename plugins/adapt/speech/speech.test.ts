import { expect, open, test } from "nsh/test";

for (const colorScheme of ["dark", "light"] as const)
  for (const [platform, width] of [
    ["windows", 1080],
    ["windows", 420],
    ["android", 390],
    ["ios", 375],
  ] as const)
    test(`${colorScheme} ${platform} ${width}: speech configuration, recognition language and sign-in`, async () => {
      const app = await open("./speech.fixture.tsx", {
        colorScheme,
        platform,
        width,
        height: 960,
        reducedMotion: true,
      });
      let notices = 0;
      const failure = async (detail: string) => {
        await app.waitFor("text:Notices " + ++notices + " " + colorScheme);
        await app.waitFor("text:" + detail);
        expect(app.count("text:" + detail)).toBe(1);
        await app.press("label:Close");
        await app.waitFor("text:" + detail, { state: "gone" });
      };
      await app.waitFor("label:Voice");
      const before = app.layout("label:Voice")!;
      expect(app.count("text:Could not load options")).toBe(0);
      await app.press("label:Voice");
      await app.waitFor("text:Could not load options");
      await app.press("text:Retry");
      await app.waitFor("text:Chosen stella");
      const after = app.layout("label:Voice")!;
      expect(after.width).toBe(before.width);
      expect(after.height).toBe(before.height);
      expect(after.x).toBe(before.x);
      expect(after.y).toBe(before.y);
      await app.waitFor("id:read-aloud-back");
      await app.waitFor("text:Speech synthesis guide");
      await app.waitFor("text:Read configured true");
      await app.press("text:Stella (female)");
      await app.press("text:Tide (male)");
      const voiceError = "The voice was not saved. Try again in a moment";
      await failure(voiceError);
      await app.waitFor("text:Chosen stella");
      await app.press("text:Stella (female)");
      await app.press("text:Tide (male)");
      await app.waitFor("text:Chosen tide");
      expect(app.count("text:" + voiceError)).toBe(0);
      await app.press("text:Back to plugins");
      await app.waitFor("text:Configured false");
      await app.waitFor("text:Checks 0");
      if (platform === "android") {
        await app.press("text:Allow and check microphone");
        await app.waitFor("text:Checks 1");
        await failure("No input detected. Check microphone access and try again.");
      }
      await app.waitFor("id:voice-input-back");
      await app.waitFor("text:Sign in to DeepSeek");
      await app.waitFor("text:Speech recognition guide");
      const choose = async () => {
        await app.press("label:Recognition service");
        await app.press("text:SenseVoiceSmall (INT8) local recognition");
      };
      await choose();
      const modelError = "Could not save recognition service. Try again.";
      await failure(modelError);
      await app.waitFor("id:speech-provider-deepseek-asr");
      await choose();
      await app.waitFor("text:Configured true");
      await app.waitFor("text:Ready true auto");
      await app.waitFor("id:speech-provider-sensevoice-local");
      expect(app.count("id:speech-provider-deepseek-asr")).toBe(0);
      await app.press("label:Recognition language");
      await app.press("text:Chinese");
      await app.waitFor("text:Ready true zh");
      await app.waitFor("text:Read configured false");
      expect(app.count("text:" + modelError)).toBe(0);
      await app.waitFor("text:Notices " + notices + " " + colorScheme);
      await app.press("text:Back to plugins");
      await app.waitFor("text:Sign in to DeepSeek");
      await app.press("text:Back to plugins");
      await app.waitFor("id:speech-provider-sensevoice-local");
      await app.waitFor("text:Ready true zh");
      expect(app.count("id:speech-provider-deepseek-asr")).toBe(0);
      await app.waitFor("text:Notices " + notices + " " + colorScheme);
      await app.press("label:Recognition service");
      await app.press("text:Studio cloud recognition");
      await app.waitFor("text:Sign in to Studio to use this service.");
      await app.waitFor("text:Configured false");
      expect(app.count("text:Sign in to DeepSeek")).toBe(0);
      expect(app.count("text:Speech recognition guide")).toBe(0);
    });

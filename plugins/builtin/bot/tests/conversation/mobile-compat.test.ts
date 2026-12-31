import { expect, open, test } from "nsh/test";

for (const [platform, width, colorScheme] of [
  ["windows", 1280, "light"],
  ["windows", 500, "dark"],
  ["android", 390, "dark"],
  ["ios", 390, "light"],
] as const) {
  test(`Bot ${platform} ${width} opens workspace images and handles private requests`, async () => {
    const app = await open("./mobile-compat.fixture.tsx", {
      platform,
      width,
      height: 900,
      colorScheme,
      reducedMotion: true,
    });
    await app.waitFor("id:bot-row-bot:a");
    await app.press("id:bot-row-bot:a");
    const input = "id:bot-secret-value-rotate";
    const submit = "id:bot-secret-submit-rotate";
    const cancelGroup = "id:bot-secret-cancel-group";
    await app.waitFor(input);
    expect(app.shows(cancelGroup)).toBe(false);
    await app.type(input, "background");
    await app.setLifecycle("background");
    await app.setLifecycle("active");
    expect(app.value(input)).toBe("");
    await app.type(input, "private-example");
    await app.press(submit);
    await app.waitFor("text:Request failed. Try again.");
    expect(app.texts().join(" ").includes("private-example")).toBe(false);
    await app.type(input, "second");
    await app.press(submit);
    await app.waitUntil(() => !app.shows(input));
    await app.waitFor("id:bot-image-preview");
    await app.press("id:bot-image-preview");
    await app.waitFor("id:image-viewer");
    await app.press("label:Close");
    if (width < 640)
      await app.press(platform === "windows" ? "id:chat-open-drawer" : "id:bot-back");
    await app.press("id:bot-inbox");
    await app.waitFor(cancelGroup);
    await app.press(cancelGroup);
    await app.waitUntil(() => !app.shows(cancelGroup));
  });
}

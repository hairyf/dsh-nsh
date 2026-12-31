import { expect, open, test } from "nsh/test";

const photo = {
  name: "harbor.png",
  type: "image/png",
  data: Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAGUlEQVR4nGP4z8BAEmIY1cAwGkr/h2vSAACQ+f8BHMfe7gAAAABJRU5ErkJggg==",
    ),
    (c) => c.charCodeAt(0),
  ),
};

for (const source of ["Upload", "Library"]) {
  test(`Bot settings: ${source} saves a picked avatar`, async () => {
    const app = await open("../fixtures/bot.fixture.tsx", {
      width: source === "Upload" ? 1200 : 590,
      height: 800,
      colorScheme: source === "Upload" ? "dark" : "light",
      platform: "windows",
      reducedMotion: true,
    });
    await app.waitFor("text:Atlas");
    await app.press("text:Atlas");
    await app.waitFor("text:Hello");
    await app.press("id:bot-details");
    await app.press("id:bot-edit-settings");
    await app.press("id:bot-edit-avatar");
    app.onPick(() => [photo]);
    await app.press(`text:${source}`);
    if (source === "Library") await app.waitFor("text:No photos in the library yet.");
    await app.keyboard.press("mod+shift+p");
    await app.press(source === "Upload" ? "text:Browse files" : "text:Import photos");
    expect(app.picks().length).toBe(1);
    // Windows deactivation sends the same outside press as a click beyond the popup.
    await app.rightClick("id:bot-close-details");
    expect(app.shows("text:Upload")).toBe(true);
    await app.keyboard.press("mod+shift+f");
    if (source === "Library") {
      await app.waitFor("label:harbor.png");
      await app.press("label:harbor.png");
      await app.press("text:Upload");
    }
    await app.waitFor("text:Replace");
    // In a compact window the settings page is itself a native overlay.
    // Open and dismiss a sibling selector to press outside the avatar popup.
    if (source === "Library") await app.press("id:bot-agent-preset");
    else await app.rightClick("id:bot-close-details");
    expect(app.shows("text:Replace")).toBe(false);
    if (source === "Library") await app.keyboard.press("Escape");
    await app.press("id:bot-edit-avatar");
    await app.waitFor("text:Remove photo");
  });
}

test("Group settings: cancelling an import allows picking again on mobile", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390,
    height: 800,
    platform: "android",
    colorScheme: "dark",
    reducedMotion: true,
  });
  await app.waitFor("text:Group");
  await app.press("text:Group");
  await app.waitFor("text:Group reply");
  await app.press("id:bot-details");
  await app.press("id:bot-edit-settings");
  await app.press("id:bot-edit-avatar");
  await app.press("text:Library");
  await app.waitFor("text:No photos in the library yet.");
  app.onPick(() => null);
  await app.press("text:Import photos");
  await app.waitFor("text:No photos in the library yet.");
  app.onPick(() => [photo]);
  await app.press("text:Import photos");
  await app.waitFor("label:harbor.png");
  await app.press("label:harbor.png");
  await app.press("text:Upload");
  await app.waitFor("text:Replace");
  await app.press("text:Remove photo");
  await app.waitFor("text:Browse files");
  await app.press("text:Browse files");
  await app.waitFor("text:Replace");
});

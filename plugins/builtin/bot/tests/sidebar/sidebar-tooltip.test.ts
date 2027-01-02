import { expect, open, test } from "nsh/test";

const rows = [
  ["id:bot-main", "Chief"],
  ["id:bot-row-bot:cat", "哈吉米"],
  ["id:bot-row-room:tauri", "DSH Tauri"],
] as const;

test("conversation hover keeps previews in the list and shows only a name on the rail", async () => {
  const app = await open("../fixtures/visual.fixture.tsx", {
    platform: "windows",
    width: 1600,
    height: 1080,
    reducedMotion: true,
  });
  const preview = "Hey! What's up? How can I help?";
  const rowPreview = `id:bot-row-bot:cat >> text:${preview}`;
  await app.waitFor("id:bot-input");
  await app.waitFor(rowPreview);
  for (const [selector, name] of rows) {
    // Count substrings too: the old tooltip combined the name and preview in one Text.
    const count = () => app.texts().filter((text) => text.includes(name)).length;
    const before = count();
    await app.hover(selector);
    await app.wait(900);
    expect(count()).toBe(before);
    expect(app.shows(rowPreview)).toBe(true);
  }
  await app.drag("label:调整侧栏宽度", { x: -240, y: 0 });
  await app.waitFor(rowPreview, { state: "gone" });
  for (const [selector, name] of rows) {
    const before = app.count(`text:${name}`);
    await app.hover(selector);
    await app.waitUntil(() => app.count(`text:${name}`) === before + 1);
    expect(app.texts().some((text) => text.includes(preview))).toBe(false);
  }
  await app.drag("label:调整侧栏宽度", { x: 220, y: 0 });
  await app.waitFor(rowPreview);
});

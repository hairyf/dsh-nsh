import { expect, open, test } from "nsh/test";

const fixture = "./chat-share.fixture.tsx";
const desktop = { platform: "windows", width: 800, height: 540, reducedMotion: true } as const;

test("compact work hides token counts and elapsed time until expanded", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:verbose");
  expect(app.shows("text:用时 1.5 秒")).toBe(false);
  expect(app.shows("text:123")).toBe(false);
  expect(app.shows("text:45 tok ·")).toBe(false);
  await app.press("id:verbose");
  await app.waitFor("text:45 tok ·");
  expect(app.shows("text:用时 1.5 秒")).toBe(true);
  expect(app.shows("text:123")).toBe(true);
});

test("share renders Markdown, scrolls independently and copies the source", async () => {
  const app = await open(fixture, desktop);
  await app.press("id:preview");
  await app.waitFor("text:Heading");
  const copyY = app.layout("text:复制")!.y;
  await app.wheel("id:palette-preview", { y: 3000 });
  await app.waitFor("text:Finish");
  expect(app.layout("text:复制")!.y).toBe(copyY);
  await app.press("text:复制");
  expect(app.clipboard()).toBe("# Heading\n\n" + "**Paragraph**\n\n".repeat(30) + "## Finish");
});

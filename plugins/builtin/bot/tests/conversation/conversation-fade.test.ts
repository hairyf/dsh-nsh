import { expect, open, test } from "nsh/test";

for (const platform of ["windows", "android"] as const) {
  test(`DS Bot: ${platform} title, short history and composer stay clear`, async () => {
    const mobile = platform === "android";
    const app = await open("../fixtures/bot.fixture.tsx", {
      platform, width: mobile ? 390 : 1280, height: 800, reducedMotion: true,
      colorScheme: mobile ? "dark" : "light",
    });
    await app.waitFor("id:bot-row-bot:a");
    await app.press("id:bot-row-bot:a");
    await app.waitFor("text:Hello");
    await app.waitFor("text:Earlier text");
    expect(app.shows("id:bot-earlier")).toBe(false);
    const title = app.layout("id:bot-conversation-header")!;
    const list = app.layout("id:app-message-list")!;
    const earlier = app.layout("text:Earlier text")!;
    const input = app.layout("id:bot-input")!;
    const message = app.layout("text:Hello")!;
    expect(mobile ? list.y >= title.y + title.height : Math.abs(list.y - title.y) <= 1).toBe(true);
    expect(earlier.y >= title.y + title.height - 1).toBe(true);
    expect(message.y >= earlier.y + earlier.height - 1).toBe(true);
    expect(message.y + message.height <= input.y).toBe(true);
    expect(earlier.y - (title.y + title.height) < 80).toBe(true);
    await app.press("id:bot-details");
    await app.waitFor("id:bot-detail-pane");
  });
}

test("DS Bot: narrow desktop scrolls under the fixed title, not the composer", async () => {
  const app = await open("../fixtures/visual.fixture.tsx", {
    platform: "windows", width: 580, height: 430, reducedMotion: true, colorScheme: "dark",
  });
  await app.waitFor("id:bot-row-bot:cat");
  await app.press("id:bot-row-bot:cat");
  await app.waitFor("id:app-message-list");
  const list = "id:app-message-list";
  const prompt = "text:接入命令行工具需要注意什么？";
  await app.scroll(list, -3000);
  await app.waitFor(prompt);
  const title = app.layout("id:bot-conversation-header")!;
  const input = app.layout("id:bot-input")!;
  expect(Math.abs(app.layout(list)!.y - title.y) <= 1).toBe(true);
  expect(app.layout(prompt)!.y >= title.y + title.height - 1).toBe(true);
  // The initial clock row and user padding sit between the title and prompt.
  await app.scroll(list, app.layout(prompt)!.y - (title.y + title.height) + 12);
  expect(app.layout(prompt)!.y < title.y + title.height).toBe(true);
  expect(app.layout("id:bot-conversation-header")!.y).toBe(title.y);
  expect(app.layout("id:bot-input")!.y).toBe(input.y);
  await app.scroll(list, 3000);
  await app.waitUntil(() => !app.shows("id:app-jump-latest"));
  const last = app.layout("text:如果需要，我可以让小助继续核对具体的文件与版本。")!;
  expect(last.y + last.height).toBeLessThanOrEqual(input.y);
  expect(app.layout("id:bot-input")!.y).toBe(input.y);
});

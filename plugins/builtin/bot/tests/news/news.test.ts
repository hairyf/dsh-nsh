import { open, test, expect } from "nsh/test";
const source = "https://dsbot.app/announcements.json";
const network = {
  [source]: {
    body: {
      schemaVersion: 1,
      announcements: [
        { id: "hello", locales: { en: { title: "First bulletin", body: "Official news" } } },
        { id: "world", locales: { en: { title: "Second bulletin", items: ["Latest news"] } } },
      ],
    },
  },
};
for (const [platform, width, colorScheme] of [
  ["windows", 1180, "light"],
  ["windows", 480, "dark"],
  ["ios", 390, "light"],
  ["android", 360, "dark"],
] as const) {
  test("Bot news: upgrade before notices on " + platform + " " + width, async () => {
    const app = await open("./news.fixture.tsx", {
      platform,
      width,
      height: 800,
      colorScheme,
      reducedMotion: true,
      storage: { "ds-bot.news.version.phone": "0.5.0-alpha.5" },
      network,
    });
    await app.waitFor("id:bot-release-dialog");
    expect(app.texts("id:bot-news-body").join(" ")).toContain("Plus theme accent colors");
    expect(app.layout("id:bot-news-done")?.clipped).toBe(false);
    await app.press("id:bot-news-feature-next");
    await app.press("id:bot-news-done");
    await app.waitFor("text:First bulletin");
    await app.press("id:bot-news-next");
    await app.waitFor("text:Second bulletin");
    await app.press("id:bot-news-done");
    await app.waitUntil(() => app.storage()["ds-bot.news.dismissed.phone"] === "hello,world");
    expect(app.storage()["ds-bot.news.version.phone"]).toBe("0.5.0");
    await app.press("label:Settings");
    await app.press("id:bot-news-open");
    await app.waitFor("text:First bulletin");
    await app.press("id:bot-news-close");
    await app.press("id:bot-release-open");
    await app.press("id:bot-news-feature-controls");
    await app.waitFor("text:intent");
    expect(app.requests().filter((r) => r.url === source)).toHaveLength(1);
  });
}
test("Bot news: desktop host owns claim and read receipt", async () => {
  const app = await open("./news.fixture.tsx", {
    platform: "windows",
    width: 860,
    height: 820,
    host: { params: { local: true } },
    reducedMotion: true,
  });
  await app.waitFor("id:bot-release-dialog");
  await app.press("id:bot-news-done");
  await app.waitFor("text:Desktop bulletin");
  await app.press("id:bot-news-done");
  await app.waitFor("text:announcement-status,release-notes-claim,announcement-dismiss");
  expect(app.requests()).toHaveLength(0);
});
test("Bot news: a downgrade preserves the newer receipt and keeps other devices independent", async () => {
  const app = await open("./news.fixture.tsx", {
    platform: "ios",
    width: 390,
    height: 800,
    reducedMotion: true,
    storage: {
      "ds-bot.news.version.phone": "0.5.1",
      "ds-bot.news.dismissed.other": "hello,world",
    },
    network,
  });
  await app.waitFor("text:First bulletin");
  await app.press("id:bot-news-close");
  await app.waitUntil(() => app.storage()["ds-bot.news.dismissed.phone"] === "hello");
  expect(app.storage()["ds-bot.news.version.phone"]).toBe("0.5.1");
  expect(app.storage()["ds-bot.news.dismissed.other"]).toBe("hello,world");
  await app.press("label:Settings");
  await app.press("id:bot-release-open");
  await app.press("id:bot-news-feature-next");
  await app.press("id:bot-news-feature-puzzle");
  await app.waitFor("text:plugins");
});
test("Bot news: device preference survives suspension and manual reopen", async () => {
  const app = await open("./news.fixture.tsx", {
    platform: "android",
    width: 390,
    height: 800,
    colorScheme: "dark",
    reducedMotion: true,
    storage: { "ds-bot.news.enabled.phone": "off" },
    network,
  });
  await app.press("label:Settings");
  await app.press("id:bot-news-open");
  await app.waitFor("text:Official notices are turned off.");
  await app.press("id:bot-news-done");
  expect(app.requests()).toHaveLength(0);
  await app.press("label:Receive official announcements");
  await app.waitUntil(() => app.storage()["ds-bot.news.enabled.phone"] === "on");
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  await app.press("id:bot-news-open");
  await app.waitFor("text:First bulletin");
});

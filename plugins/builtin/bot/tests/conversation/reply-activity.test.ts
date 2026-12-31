import { expect, open, test } from "nsh/test";

for (const platform of ["windows", "android"] as const) {
  test(`DS Bot: ${platform} send, live tool, stop and settle`, async () => {
    const app = await open("../fixtures/bot.fixture.tsx", {
      width: platform === "windows" ? 1200 : 390,
      height: 800,
      platform,
      reducedMotion: true,
    });
    await app.waitFor("id:bot-row-bot:a");
    await app.press("id:bot-row-bot:a");
    await app.waitFor("text:Hello");
    await app.type("id:bot-input", "没什么");
    await app.press("id:bot-send");
    await app.waitFor("id:bot-stop");
    expect(app.shows("id:bot-live-voice")).toBe(false);
    expect(app.shows("text:Working…")).toBe(false);
    await app.waitFor("id:bot-reply-activity");
    await app.waitFor("text:Opening a file…");
    expect(app.shows("id:bot-reply-elapsed")).toBe(platform === "windows");
    await app.press("id:bot-stop");
    await app.waitFor("text:Stopped");
    await app.waitFor("id:bot-stop", { state: "gone" });
    await app.waitFor("id:bot-live-voice");
    await app.waitFor("id:bot-reply-activity", { state: "gone" });
  });
}

const fixture = "./reply-activity.fixture.tsx";
test("DS Bot narrow desktop: clock, pinned group approval and stop survive activity retirement", async () => {
  const app = await open(fixture, { width: 480, height: 740, platform: "windows", colorScheme: "dark", reducedMotion: true });
  await app.waitFor("id:bot-reply-activity");
  expect(app.layout("id:bot-reply-activity")?.height).toBe(36);
  expect(app.texts().some(t => t.startsWith("· 1m "))).toBe(true);
  await app.keyboard.press("mod+shift+g");
  await app.press("id:bot-speaking-a");
  await app.waitFor("text:File contents");
  expect(app.shows("id:bot-allow-other")).toBe(false);
  await app.keyboard.press("Escape");
  await app.waitFor("id:bot-group-activity", {state:"gone"});
  await app.press("id:bot-speaking-a");
  await app.press("id:bot-allow-bound");
  await app.waitFor("text:allowed");
  await app.waitFor("id:bot-allow-bound", {state:"gone"});
  await app.press("id:bot-activity-stop");
  await app.waitFor("id:bot-activity-stop", {state:"gone"});
  expect(app.shows("id:bot-speaking-a")).toBe(false);
  await app.press("id:bot-activity-open");
  await app.waitFor("text:open:a");
});
test("DS Bot mobile: switch speaker, release stop immediately, retry a multi-answer without losing its draft", async () => {
  const app = await open(fixture, {width:360,height:800,platform:"android", colorScheme:"light"});
  await app.waitFor("text:想一想…");
  await app.keyboard.press("mod+shift+w");
  await app.waitFor("text:上网搜索…");
  await app.keyboard.press("mod+shift+g");
  await app.waitFor("text:Atlas · 打开文件…");
  await app.keyboard.press("mod+shift+q");
  await app.waitFor("text:idle");
  await app.waitFor("id:bot-reply-activity", {state:"gone"});
  await app.press("text:One");
  await app.press("text:Two");
  await app.type("id:bot-own-answer", "more");
  expect(app.shows("text:1:One,Two:more")).toBe(false);
  await app.press("id:bot-answer");
  await app.waitFor("text:1:One,Two:more");
  expect(app.value("id:bot-own-answer")).toBe("more");
  await app.press("id:bot-answer");
  await app.waitFor("text:2:One,Two:more");
  await app.keyboard.press("mod+shift+x");
  expect(app.enabled("id:bot-allow-single")).toBe(false);
  await app.keyboard.press("mod+shift+x");
  await app.press("id:bot-reject-single");
  await app.waitFor("text:reject");
});


test("DS Bot desktop: switching to another DM closes the group dialog and skips the previous row's exit", async () => {
  const app = await open(fixture, { width: 860, height: 680, platform: "windows", reducedMotion: false });
  await app.waitFor("id:bot-reply-activity");
  await app.keyboard.press("mod+shift+g");
  await app.press("id:bot-speaking-a");
  await app.waitFor("text:File contents");
  await app.keyboard.press("mod+shift+b");
  await app.waitFor("id:bot-group-activity", {state:"gone"});
  await app.waitFor("text:idle");
  expect(app.shows("id:bot-speaking-a")).toBe(false);
  expect(app.shows("id:bot-reply-activity")).toBe(false);
});

test("DS Bot desktop: a single option answers once, then approval remains protected when read-only", async () => {
  const app = await open(fixture, { width: 560, height: 740, platform: "windows", reducedMotion: true });
  await app.waitFor("id:bot-reply-activity");
  await app.keyboard.press("mod+shift+y");
  await app.waitFor("text:Ready?");
  expect(app.shows("id:bot-answer")).toBe(false);
  await app.press("text:Yes");
  await app.waitFor("text:Ready?", {state:"gone"});
  expect(app.shows("text:1:Yes")).toBe(true);
  await app.keyboard.press("mod+shift+x");
  expect(app.enabled("id:bot-allow-single")).toBe(false);
  expect(app.enabled("id:bot-reject-single")).toBe(false);
  await app.keyboard.press("mod+shift+x");
  await app.press("id:bot-reject-single");
  await app.waitFor("text:reject");
});

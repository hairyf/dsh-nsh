import { expect, open, test } from "nsh/test";

const search = "label:搜索这台电脑上的对话";

for (const [width, colorScheme] of [
  [1100, "light"],
  [360, "dark"],
] as const) {
  test(`search reveals the matching row after sync, then moves between matches (${width})`, async () => {
    const app = await open("./session-search.fixture.tsx", {
      platform: "windows",
      width,
      height: 620,
      colorScheme,
      reducedMotion: true,
    });
    await app.waitFor(search);
    await app.type(search, "同步完成");
    await app.waitFor("text:项目记录");
    expect(app.layout("id:session-search-result-s")!.clipped).toBe(false);
    await app.press("text:项目记录");
    await app.waitFor("text:正在同步对话…");
    await app.press("id:sync");
    await app.waitFor("id:app-highlight-m9");
    expect(app.shows("id:app-msg-m9")).toBe(true);
    expect(app.shows("id:app-msg-m69")).toBe(false);
    expect(app.shows("id:app-jump-latest")).toBe(false);
    const highlight = app.layout("id:app-highlight-m9")!;
    const list = app.layout("id:app-message-list")!;
    expect(highlight.x - list.x >= 6).toBe(true);
    expect(list.x + list.width - highlight.x - highlight.width >= 6).toBe(true);
    const next = app.layout("id:message-search-next")!;
    expect(app.layout("id:message-search-close")!.clipped).toBe(false);
    await app.press("id:message-search-next");
    await app.waitFor("id:app-highlight-u45");
    expect(app.shows("id:app-jump-latest")).toBe(false);
    expect(app.layout("id:message-search-next")!.x).toBe(next.x);
    expect(app.layout("id:app-highlight-u45")!.width).toBe(highlight.width);
    expect(app.shows("id:app-msg-m45")).toBe(true);
    expect(app.shows("text:2 / 2")).toBe(true);
    await app.press("id:message-search-prev");
    await app.waitFor("id:app-highlight-m9");
    await app.press("id:message-search-close");
    expect(app.shows("id:app-highlight-m9")).toBe(false);
    await app.waitFor("id:app-jump-latest");
    await app.press("id:search");
    await app.waitFor(search);
    await app.type(search, "项目");
    await app.waitFor("id:session-search-result-s");
    await app.press("id:session-search-result-s");
    await app.waitFor(search, { state: "gone" });
    expect(app.shows("id:message-search-next")).toBe(false);
  });
}

test("restore preserves the selected archived excerpt", async () => {
  const app = await open("./session-search.fixture.tsx", {
    platform: "windows",
    width: 620,
    height: 620,
    reducedMotion: true,
  });
  await app.waitFor(search);
  await app.type(search, "同步完成");
  await app.waitFor("text:历史记录");
  await app.press("text:历史记录");
  await app.waitFor("text:恢复并打开");
  await app.press("text:恢复并打开");
  await app.waitFor("text:正在同步对话…");
  await app.press("id:sync");
  await app.waitFor("id:app-highlight-u45");
  expect(app.shows("text:2 / 2")).toBe(true);
});

test("an indexed result outside the cached tail waits for the full transcript", async () => {
  const app = await open("./session-search.fixture.tsx", {
    platform: "windows",
    width: 800,
    height: 620,
    reducedMotion: true,
  });
  await app.waitFor(search);
  await app.type(search, "项目");
  await app.waitFor("id:session-search-result-s");
  await app.press("id:session-search-result-s");
  await app.waitFor("text:正在同步对话…");
  await app.press("id:sync");
  await app.waitFor("id:app-msg-m69");
  await app.press("id:leave");
  await app.waitFor(search);
  await app.type(search, "第一次");
  await app.waitFor("id:session-search-result-s");
  await app.press("id:session-search-result-s");
  await app.waitFor("id:app-msg-m69");
  expect(app.shows("id:app-highlight-m9")).toBe(false);
  await app.press("id:sync");
  await app.waitFor("id:app-highlight-m9");
  expect(app.shows("id:app-msg-m9")).toBe(true);
});

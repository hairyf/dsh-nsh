import { expect, open, test } from "nsh/test";
import { markdownSections } from "../features/chat/chat-markdown";
import { blocks } from "../../components/longbridge/markdown";
import { splitWorkspaceImages } from "../../components/longbridge/markdown-images";

const desktop = { platform: "windows", width: 800, height: 750, clock: {} } as const;
const live = "id:app-msg-live-1";
test("stream reply: first packet, same row commit and bounded drain", async () => {
  const app = await open("./stream-reply.fixture.tsx", desktop);
  const clock = app.clock!;
  clock.pause();
  await app.press("id:start");
  const count = () => app.texts().find((t) => t.startsWith("答"))!.length;
  const first = count();
  expect(first > 0 && first < 128).toBe(true);
  await clock.runFor(16);
  expect(count() > first && count() < 128).toBe(true);
  await app.press("id:finish");
  expect(app.shows("id:app-msg-msg-1")).toBe(true);
  expect(count() < 128).toBe(true);
  await clock.runFor(16);
  expect(count() < 128).toBe(true);
  await clock.runFor(48);
  expect(count()).toBe(128);
});

for (const action of ["switch", "stop", "history"])
  test(`stream reply: ${action} cancels pending frames`, async () => {
    const app = await open("./stream-reply.fixture.tsx", desktop);
    app.clock!.pause();
    await app.press("id:start");
    await app.press(`id:${action}`);
    const expected = action === "switch" ? "New session" : "答".repeat(128);
    expect(app.texts()).toContain(expected);
    await app.clock!.runFor(200);
    expect(app.texts()).toContain(expected);
  });

for (const [platform, width, colorScheme] of [
  ["windows", 880, "light"],
  ["windows", 460, "dark"],
  ["android", 360, "light"],
  ["ios", 390, "dark"],
] as const)
  test(`stream reply: stable lines and safe links on ${platform} ${width}`, async () => {
    const app = await open("./stream-reply.fixture.tsx", {
      ...desktop,
      platform,
      width,
      colorScheme,
    });
    const clock = app.clock!;
    clock.pause();
    await app.press("id:prose");
    await clock.runFor(170);
    const y = app.layout("text:First line")!.y;
    await app.press("id:link");
    expect(app.texts()).toContain("First line");
    for (let n = 0; n < 9; n++) {
      await clock.runFor(16);
      const text = app.texts().find((t) => t.startsWith("First line"))!;
      expect(text?.startsWith("First line")).toBe(true);
      expect(app.layout(`text:${text}`)!.y).toBe(y);
    }
    const first = "text:First line link";
    expect(app.shows(first)).toBe(true);
    await app.press("id:next");
    expect(app.texts()).toContain("First line link");
    await clock.runFor(170);
    expect(app.layout(first)!.y).toBe(y);
    const second = app.layout("text:unsafe")!;
    expect(second.y).toBe(y + app.layout(first)!.height + 17);
    await expect(app.press("text:unsafe")).rejects.toThrow("no pressable view");
    expect(app.openedUrls()).toEqual([]);
    const height = app.layout(live)!.height;
    await app.press("id:finish");
    expect(app.layout("id:app-msg-msg-1")!.height).toBe(height);
    await app.press("id:history");
    expect(app.layout("id:app-msg-other")!.height).toBe(height);
    expect(app.layout(first)!.y).toBe(y);
    expect(app.layout("text:unsafe")!.y).toBe(second.y);
  });

test("stream reply: scroll anchor when reading history and after returning", async () => {
  const app = await open("./stream-reply.fixture.tsx", desktop);
  const clock = app.clock!;
  clock.pause();
  await app.press("id:long");
  await clock.runFor(600);
  const y = () => app.layout(live)!.y;
  const end = y();
  await app.wheel("id:app-message-list", { y: -400 });
  await clock.runFor(600);
  const up = y();
  expect(up > end).toBe(true);
  expect(app.shows("id:app-jump-latest")).toBe(true);
  await app.press("id:more");
  await clock.runFor(200);
  expect(y()).toBe(up);
  await app.press("id:app-jump-latest >> role:button");
  await clock.runFor(900);
  expect(y() < end).toBe(true);
  const bottom = y();
  await app.press("id:more");
  await clock.runFor(200);
  expect(y() < bottom).toBe(true);
  expect(app.shows("id:app-jump-latest")).toBe(false);
});

test("stream Markdown: exact block semantics at each append and correction", () => {
  const split = markdownSections();
  const parse = (s: string) => blocks(s, true).flatMap(splitWorkspaceImages);
  for (const body of [
    "````js\ncode\n```\n\nline\n````",
    "~~~js\ncode\n\nline\n~~~",
    "$$\nx\n\n+ y\n$$",
    "| a | b |\n| --- | --- |\n| x | y |",
    "- one\n  two\n- three",
    "> one\n> two",
    "# title",
    '<x-widget\n\nsrc="widget://abc">\n\n</x-widget>',
    "widget://app",
    "[pic](./sample.png)",
    "![x](https://example.org/a.jpg)",
  ]) {
    const source = `intro\r\n\r\n${body}\n\nend`;
    for (let i = 0; i <= source.length; i++) {
      const text = source.slice(0, i);
      const parts = split(text).map((s) => s.text ?? text.slice(s.start));
      expect(parts.join("")).toBe(text);
      expect(parts.flatMap(parse)).toEqual(parse(text));
    }
  }
});

test("stream Markdown: a 600 paragraph prefix stays stable through 120 arrivals", () => {
  const split = markdownSections();
  const prefix = Array.from(
    { length: 600 },
    (_, i) => `Paragraph ${i} of the reply, with **bold** text and \`code\`.\n\n`,
  ).join("");
  const chunk = "ab协作".repeat(6);
  const initial = split(prefix + chunk);
  expect(initial[0].text).toBe(prefix);
  for (let i = 2; i <= 120; i++) {
    const text = prefix + chunk.repeat(i);
    const parts = split(text);
    expect(parts === initial).toBe(true);
    expect(text.slice(parts[1].start)).toBe(chunk.repeat(i));
  }
});

test("stream reply: keep web navigation and compact only a settled cut-off link", async () => {
  const app = await open("./stream-reply.fixture.tsx", desktop);
  const clock = app.clock!;
  clock.pause();
  await app.press("id:web");
  await clock.runFor(170);
  await app.press("text:valid");
  await app.press("id:math");
  await clock.runFor(170);
  await app.press("text:math");
  await app.press("id:cut");
  await clock.runFor(170);
  expect(app.texts()).not.toContain("cut（链接不完整）");
  await app.press("id:finish");
  expect(app.texts()).toContain("cut（链接不完整）");
  expect(app.openedUrls()).toEqual(["https://example.org/path?x=1", "https://example.org/eq"]);
});

for (const action of ["mixed", "next-line"])
  test(`stream reply: ${action} matches settled history`, async () => {
    const app = await open("./stream-reply.fixture.tsx", { ...desktop, height: 1200 });
    const clock = app.clock!;
    clock.pause();
    await app.press("id:prose");
    await clock.runFor(300);
    const first = app.layout("text:First line")!.y;
    if (action === "next-line") {
      await app.press("id:cut");
      await clock.runFor(300);
    }
    await app.press(`id:${action}`);
    await clock.runFor(800);
    expect(app.layout("text:First line")!.y).toBe(first);
    const liveHeight = app.layout(live)!.height;
    await app.press("id:finish");
    const settled = app.texts();
    if (action === "next-line") {
      expect(settled).toContain("cut（链接不完整） 下一行");
      await expect(app.press("text:cut（链接不完整） 下一行")).rejects.toThrow("no pressable view");
      await app.press("text:web-tail");
      expect(app.openedUrls()).toEqual(["https://example.org/tail"]);
    } else {
      for (const label of ["one", "two", "标题", "quote", "last"]) expect(settled).toContain(label);
    }
    expect(app.layout("id:app-msg-msg-1")!.height).toBe(liveHeight);
    await app.press("id:history");
    expect(app.layout("id:app-msg-other")!.height).toBe(liveHeight);
    expect(app.layout("text:First line")!.y).toBe(first);
    expect(app.texts()).toEqual(settled);
  });

test("stream reply: ink dries once for each new range", async () => {
  const app = await open("./stream-reply.fixture.tsx", desktop);
  const clock = app.clock!;
  clock.pause();
  await app.press("id:ink");
  const opacity = (text: string) => parseInt(app.spanStyle("text:" + text).color.slice(-2), 16);
  const initial = opacity("墨");
  expect(initial > 0 && initial < 120).toBe(true);
  await clock.runFor(48);
  const more = opacity("墨");
  expect(more > initial && more < 255).toBe(true);
  await app.press("id:emoji");
  await clock.runFor(16);
  expect(app.texts()).toContain("墨👩🏽‍💻");
  const old = opacity("墨"),
    fresh = opacity("👩🏽‍💻");
  expect(old > more && fresh < old).toBe(true);
  await clock.runFor(64);
  expect(opacity("墨")).toBe(255);
  expect(opacity("👩🏽‍💻")).toBeLessThan(255);
  await clock.runFor(80);
  expect(opacity("👩🏽‍💻")).toBe(255);
});

for (const action of [
  "finish",
  "stop",
  "disable",
  "inactive",
  "background",
  "history",
  "switch",
  "reduced",
  "join",
] as const)
  test(`stream reply: no stale ink on ${action}`, async () => {
    const app = await open("./stream-reply.fixture.tsx", {
      ...desktop,
      reducedMotion: action === "reduced",
    });
    const clock = app.clock!;
    clock.pause();
    await app.press("id:ink");
    const opaque = (text: string) => app.spanStyle("text:" + text).color.endsWith("ff");
    expect(opaque("墨")).toBe(action === "reduced");
    if (action === "inactive" || action === "background") {
      await app.setLifecycle(action);
      expect(opaque("墨")).toBe(true);
      await app.press("id:emoji");
      await app.setLifecycle("active");
      expect(opaque("👩🏽‍💻")).toBe(true);
    } else if (action === "disable") {
      await app.press("id:disable");
      expect(opaque("墨")).toBe(true);
      await app.press("id:emoji");
      await app.press("id:disable");
      expect(opaque("👩🏽‍💻")).toBe(true);
    } else if (action !== "reduced") await app.press("id:" + action);
    await clock.runFor(16);
    const text = action === "switch" ? "New session" : "墨";
    expect(opaque(text)).toBe(true);
    await clock.runFor(150);
    expect(opaque(text)).toBe(true);
  });

test("stream reply: a new paragraph does not replay the old one", async () => {
  const app = await open("./stream-reply.fixture.tsx", {
    ...desktop,
    platform: "android",
    width: 360,
    colorScheme: "dark",
  });
  const clock = app.clock!;
  clock.pause();
  await app.press("id:ink");
  await clock.runFor(140);
  const style = app.spanStyle("text:墨");
  await app.press("id:paragraph");
  await clock.runFor(48);
  expect(app.spanStyle("text:墨")).toEqual(style);
  expect(app.spanStyle("text:字").color).not.toBe(style.color);
  await clock.runFor(130);
  expect(app.spanStyle("text:字")).toEqual(style);
});

test("stream reply: selecting rendered text preserves formatting and link labels", async () => {
  const app = await open("./stream-reply.fixture.tsx", desktop);
  const clock = app.clock!;
  clock.pause();
  await app.press("id:prose");
  await clock.runFor(200);
  await app.press("id:link");
  await clock.runFor(150);
  expect(app.spanStyle("text:line").fontWeight).toBe(600);
  expect(app.spanStyle("text:link").underline).toBe(true);
  await app.drag("text:First line link", { x: -400, y: 0 });
  await app.keyboard.press("mod+c");
  expect(app.clipboard()).toBe("First line link");
});

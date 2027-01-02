import { expect, open, test } from "nsh/test";
for (const reducedMotion of [false, true])
  test(`stream text: reduced motion ${reducedMotion}`, async () => {
    const app = await open("./stream-text.fixture.tsx", {
      platform: "windows",
      width: 500,
      height: 720,
      clock: {},
      reducedMotion,
    });
    await app.waitFor("text:A");
    const clock = app.clock!;
    clock.pause();
    await app.press("id:append");
    await clock.runFor(55);
    expect(app.shows("text:A😀BCDEFGHI")).toBe(true);
    expect(app.spanStyle("text:😀").color.endsWith("ff")).toBe(reducedMotion);
    await app.press("id:replace");
    await clock.runFor(150);
    expect(app.shows("text:new")).toBe(true);
    await app.press("id:burst");
    await clock.runFor(10);
    await app.press("id:burst");
    await clock.runFor(15);
    expect(app.shows("text:new" + "字".repeat(256))).toBe(true);
    await app.press("id:finish");
    expect(app.shows("text:new" + "字".repeat(256))).toBe(true);
  });

test("stream text: rewrite, appended snapshots and identity change", async () => {
  const app = await open("./stream-text.fixture.tsx", {
    platform: "windows",
    width: 500,
    height: 900,
    clock: {},
  });
  const clock = app.clock!;
  clock.pause();
  await app.press("id:rewrite");
  expect(app.shows("text:B")).toBe(true);
  await app.press("id:burst");
  await clock.runFor(16);
  expect(app.shows("text:B" + "字".repeat(128))).toBe(true);
  await app.press("id:switch");
  expect(app.shows("text:B" + "字".repeat(128))).toBe(true);
  await app.press("id:append");
  await clock.runFor(200);
  expect(app.shows("text:A😀BCDEFGHI")).toBe(true);
});

test("stream text: new words and Han characters fade in sequence", async () => {
  const app = await open("./stream-text.fixture.tsx", {
    platform: "windows",
    width: 500,
    height: 720,
    clock: {},
  });
  const clock = app.clock!;
  clock.pause();
  await clock.runFor(600);
  await app.press("id:prose");
  await clock.runFor(80);
  const opacity = (word: string) => parseInt(app.spanStyle("text:" + word).color.slice(-2), 16);
  expect(opacity("A")).toBe(255);
  expect(opacity("Hello")).toBeGreaterThan(opacity("world"));
  expect(opacity("你")).toBeGreaterThan(opacity("好"));
  await clock.runFor(550);
  expect(opacity("好")).toBe(255);
});

test("stream text: large backfills skip reveal", async () => {
  const app = await open("./stream-text.fixture.tsx", {
    platform: "windows",
    width: 800,
    height: 900,
    clock: {},
  });
  const clock = app.clock!;
  clock.pause();
  await app.press("id:big");
  expect(app.spanStyle("text:A" + "x".repeat(1024)).color.endsWith("ff")).toBe(true);
  expect(app.shows("text:A" + "x".repeat(1024))).toBe(true);
});

test("stream text: whole graphemes, pause and resume without replay", async () => {
  const app = await open("./stream-text.fixture.tsx", {
    platform: "android",
    width: 390,
    height: 900,
    clock: {},
  });
  const clock = app.clock!;
  clock.pause();
  await app.press("id:emoji");
  const clusters = Array(5).fill(["👩🏽‍💻", "🇨🇳", "é"]).flat();
  for (let i = 0; i < 5; i++) {
    await clock.runFor(16);
    expect(app.shows("text:A" + clusters.join(""))).toBe(true);
  }
  for (const state of ["inactive", "background"] as const) {
    await app.press("id:burst");
    await app.setLifecycle(state);
    const next = "A" + clusters.join("") + "字".repeat(state === "inactive" ? 128 : 256);
    expect(app.shows("text:" + next)).toBe(true);
    await app.setLifecycle("active");
    await clock.runFor(170);
    expect(app.shows("text:" + next)).toBe(true);
  }
});

import { expect, open, test } from 'nsh/test';
for (const reducedMotion of [false,true]) test(`stream text: reduced motion ${reducedMotion}`, async () => {
  const app = await open('./stream-text.fixture.tsx', {platform:'windows',width:500,height:720,clock:{},reducedMotion});
  await app.waitFor('text:A');
  const clock = app.clock!;
  clock.pause();
  await app.press('id:append');
  await clock.runFor(55);
  expect(app.shows('text:A😀BCDEFGHI')).toBe(reducedMotion);
  if (!reducedMotion) expect(app.texts().some(t => t.startsWith('A😀') && t.length < 11)).toBe(true);
  await app.press('id:replace');
  await clock.runFor(150);
  expect(app.shows('text:new')).toBe(true);
  await app.press('id:burst');
  await clock.runFor(10);
  await app.press('id:burst');
  await clock.runFor(15);
  const count = reducedMotion ? 256 : 32;
  expect(app.shows('text:new' + '字'.repeat(count))).toBe(true);
  await app.press('id:finish');
  expect(app.shows('text:new' + '字'.repeat(256))).toBe(true);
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
  expect(app.texts().some((t) => t.startsWith("B字") && t.length < 129)).toBe(true);
  await app.press("id:switch");
  expect(app.shows("text:B" + "字".repeat(128))).toBe(true);
  await app.press("id:append");
  await clock.runFor(200);
  expect(app.shows("text:A😀BCDEFGHI")).toBe(true);
});

test("stream text: large bursts spread across frames with a bounded tail", async () => {
  const app = await open("./stream-text.fixture.tsx", {
    platform: "windows",
    width: 800,
    height: 900,
    clock: {},
  });
  const clock = app.clock!;
  clock.pause();
  await app.press("id:big");
  let last = 1;
  for (let i = 0; i < 6; i++) {
    await clock.runFor(16);
    const now = app.texts().find((t) => t.startsWith("A"))!.length;
    expect(now > last && now - last <= 160).toBe(true);
    last = now;
  }
  await clock.runFor(65);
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
    expect(
      clusters.some((_, j) => app.texts().includes("A" + clusters.slice(0, j + 1).join(""))),
    ).toBe(true);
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

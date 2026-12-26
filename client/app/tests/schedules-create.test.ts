import { expect, open, test } from "nsh/test";

const main = "id:schedules-new-button";
const more = "id:schedules-create-more";
const chat = "id:schedules-create-chat";
const manual = "id:schedules-create-manual";
const editor = "id:schedule-detail-pane";

test("schedule creation: the primary half opens the editor directly", async () => {
  const app = await open("./schedules-create.fixture.tsx", { platform: "windows", width: 1080, height: 800, reducedMotion: true });
  await app.waitFor(main);
  await app.hover(main);
  await app.press(main);
  await app.waitFor(editor);
  expect(app.shows(manual)).toBe(false);
  expect(app.shows("id:chat-started")).toBe(false);
});

for (const platform of ["windows", "android"] as const) test(`schedule creation: adjacent menu and independent actions on ${platform}`, async () => {
  const width = platform === "windows" ? 1080 : 360;
  const app = await open("./schedules-create.fixture.tsx", { platform, width, height: 800, reducedMotion: true });
  await app.waitFor(more);
  const left = app.layout(main)!, right = app.layout(more)!;
  expect(left.height).toBe(32);
  expect(right.height).toBe(32);
  expect(right.width).toBe(32);
  expect(left.y).toBe(right.y);
  expect(Math.abs(left.x + left.width - right.x) < 0.5).toBe(true);
  expect(left.x >= 0 && right.x + right.width <= width).toBe(true);
  if (platform === "windows") await app.hover(more);
  await app.press(more);
  await app.waitFor(chat);
  expect(app.shows(manual)).toBe(true);
  expect(app.shows(editor)).toBe(false);
  for (const item of [chat, manual]) {
    const rect = app.layout(item)!;
    expect(rect.x >= 0 && rect.x + rect.width <= width).toBe(true);
    expect(rect.y >= 0 && rect.y + rect.height <= 800).toBe(true);
  }
  await app.press(chat);
  await app.waitFor("id:chat-started");
  expect(app.shows(editor)).toBe(false);
  await app.press(more);
  await app.waitFor(manual);
  await app.press(manual);
  await app.waitFor(editor);
});

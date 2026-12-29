import { expect, open, test } from "nsh/test";

const main = "id:schedules-new-button";
const more = "id:schedules-create-more";
const chat = "id:schedules-create-chat";
const manual = "id:schedules-create-manual";
const editor = "id:schedule-detail-pane";

for (const [platform, width, fontScale] of [["android", 300, 1], ["ios", 360, 1.4], ["windows", 1020, 1]] as const) {
  test("schedule creation keeps actions and long destinations in bounds on " + platform, async () => {
    const app = await open("./schedules-create.fixture.tsx", {
      platform, width, height: 1080, fontScale, reducedMotion: true, host: { params: { english: true } },
    });
    await app.waitFor(main);
    const title = app.layout("text:Schedules")!;
    const menu = app.layout(more)!;
    expect(menu.x + menu.width <= width - 16).toBe(true);
    expect(menu.y >= title.y + title.height).toBe(platform !== "windows");
    await app.press(main);
    await app.waitFor(editor);
    for (const label of ["New conversation (reused)", "Audit of sales and marketing documents"]) {
      const field = app.layout("text:" + label)!;
      expect(field.width > 100 && field.x + field.width <= width - 16).toBe(true);
    }
  });
}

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

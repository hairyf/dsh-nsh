import { expect, open, test } from "nsh/test";

const fixture = "./action.fixture.tsx";
const desktop = { platform: "windows", width: 960, height: 540, reducedMotion: true } as const;
const trigger = "id:rewind-message";
const restore = "text:撤回对话和文件";
for (const [platform, width, colorScheme] of [["windows", 960, "light"], ["windows", 440, "dark"], ["android", 360, "dark"]] as const) {
  test(`rewind with file preview on ${platform} ${width}`, async () => {
    const app = await open(fixture, { ...desktop, platform, width, colorScheme });
    await app.press("text:继续");
    await app.waitFor(trigger);
    await app.press(trigger);
    await app.waitFor(restore);
    await app.press(restore);
    await app.waitFor("text:恢复 src/app.ts");
    expect(app.shows("text:删除 new.txt")).toBe(true);
    await app.press("text:返回");
    await app.waitFor(restore);
    if (platform === "android") await app.back();
    else await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows(restore));
    expect(app.shows("text:||")).toBe(true);
    await app.press(trigger);
    await app.waitFor(restore);
    await app.press(restore);
    await app.press("text:确认撤回");
    await app.waitFor("text:both|继续|原话");
  });
}

test("rewind keyboard navigation returns from the impact list and confirms", async () => {
  const app = await open(fixture, desktop);
  await app.press("text:继续");
  await app.press(trigger);
  await app.waitFor(restore);
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitFor("text:恢复 src/app.ts");
  await app.keyboard.press("escape");
  await app.waitFor(restore);
  await app.keyboard.press("up");
  await app.keyboard.press("enter");
  await app.waitFor("text:确认撤回");
  await app.keyboard.press("enter");
  await app.waitFor("text:both|继续|原话");
});

test("retry a failed preview and rewind only the conversation", async () => {
  const app = await open(fixture, desktop);
  await app.keyboard.press("mod+shift+1");
  await app.press("text:继续");
  await app.press(trigger);
  await app.waitFor("text:重试");
  await app.press("text:重试");
  await app.waitFor(restore);
  await app.press("text:仅撤回对话");
  await app.waitFor("text:conversation|继续|原话");
});

for (const width of [440, 960]) {
  test("sending and delivered messages reserve the same space at " + width, async () => {
    const app = await open(fixture, { ...desktop, width });
    await app.keyboard.press("mod+shift+5");
    await app.waitFor("text:发送中…");
    const bubble = app.layout("text:继续");
    const next = app.layout("text:||");
    await app.keyboard.press("mod+shift+6");
    await app.waitFor("id:app-msg-msg-3");
    expect(app.layout("text:继续")).toEqual(bubble);
    expect(app.layout("text:||")).toEqual(next);
  });
}

test("withdrawing pending steering preserves an existing draft", async () => {
  const app = await open(fixture, desktop);
  await app.keyboard.press("mod+shift+4");
  await app.waitFor("text:插话内容");
  expect(app.viewStyle(trigger)).toEqual(app.viewStyle("label:移出队列"));
  await app.press(trigger);
  await app.waitFor("text:确认撤回");
  expect(app.shows(restore)).toBe(false);
  await app.press("text:取消");
  await app.waitUntil(() => !app.shows("text:确认撤回"));
  await app.press(trigger);
  await app.press("text:确认撤回");
  await app.waitFor("text:retract|现有草稿|");
});

test("a late rewind cannot replace another draft", async () => {
  const app = await open(fixture, desktop);
  await app.keyboard.press("mod+shift+2");
  await app.press("text:继续");
  await app.press(trigger);
  await app.waitFor(restore);
  await app.press("text:仅撤回对话");
  await app.waitFor("text:conversation||");
  await app.keyboard.press("mod+shift+3");
  await app.waitFor("text:conversation|other|");
});

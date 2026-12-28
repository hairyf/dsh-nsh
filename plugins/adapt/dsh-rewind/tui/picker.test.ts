import { expect, open, test, type App } from "nsh/test";

const input = "id:tui-composer-input";
const fixture = "./picker.fixture.tsx";

async function command(app: App) {
  await app.type(input, "/rewind");
  await app.keyboard.press("enter");
  await app.waitFor("id:tui-rewind-0");
}

test("terminal: /rewind previews workspace changes and commits after confirmation", async () => {
  const app = await open(fixture, { width: 104 * 8, height: 28 * 16, colorScheme: "dark" });
  await app.waitFor(input);
  await command(app);
  await app.keyboard.press("down");
  await app.waitFor("text:❯ 修复搜索，顺便忽略首尾空格。");
  await app.keyboard.press("enter");
  await app.waitFor("id:tui-rewind-both");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  await app.waitFor("text:恢复 src/search.ts");
  expect(app.shows("text:删除 tests/search.test.ts")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("id:tui-rewind-both");
  await app.press("id:tui-rewind-both");
  await app.waitFor("text:Enter 确认撤回");
  await app.press("id:tui-rewind-enter");
  await app.waitFor("text:both");
  await app.waitUntil(() => app.value(input) === "修复搜索，顺便忽略首尾空格。");
});

test("terminal: double Escape opens the picker and a failed preview can be retried", async () => {
  const app = await open(fixture, { width: 46 * 8, height: 24 * 16, colorScheme: "light" });
  await app.waitFor(input);
  await app.keyboard.press("alt+1");
  await app.keyboard.press("escape");
  await app.keyboard.press("escape");
  await app.waitFor("id:tui-rewind-0");
  await app.keyboard.press("enter");
  await app.waitFor("id:tui-rewind-retry");
  await app.keyboard.press("enter");
  await app.waitFor("id:tui-rewind-conversation");
  await app.keyboard.press("enter");
  await app.waitFor("text:conversation");
  await app.waitUntil(() => app.value(input) === "补充测试并运行搜索用例。");
});

test("terminal: /rewind stays open and retries when the host is unavailable", async () => {
  const app = await open(fixture, { width: 80 * 8, height: 24 * 16 });
  await app.waitFor(input);
  await app.keyboard.press("alt+3");
  await app.type(input, "/rewind");
  await app.keyboard.press("enter");
  await app.waitFor("id:tui-rewind-unavailable");
  expect(app.shows("id:tui-overlay-filter")).toBe(false);
  await app.press("id:tui-rewind-unavailable");
  await app.waitFor("id:tui-rewind-0");
  await app.keyboard.press("enter");
  await app.waitFor("id:tui-rewind-conversation");
  await app.keyboard.press("escape");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tui-rewind"));
  expect(app.value(input)).toBe("");
});

test("terminal: pending steering requires explicit confirmation", async () => {
  const app = await open(fixture, { width: 104 * 8, height: 28 * 16 });
  await app.waitFor(input);
  await app.keyboard.press("alt+2");
  await command(app);
  await app.keyboard.press("enter");
  await app.waitFor("text:撤回这条插话？");
  await app.keyboard.press("escape");
  await app.waitFor("id:tui-rewind-0");
  await app.keyboard.press("enter");
  await app.waitFor("text:Enter 确认撤回");
  await app.keyboard.press("enter");
  await app.waitFor("text:retracted");
  await app.waitUntil(() => app.value(input) === "检查一下空输入。");
});

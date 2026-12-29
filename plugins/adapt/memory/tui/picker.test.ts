import { test, open } from "nsh/test";

test("terminal memory switches scope and approves a rule from its detail", async () => {
  const app = await open("./picker.fixture.tsx", { width: 832, height: 448, colorScheme: "dark" });
  await app.waitFor("id:tui-composer-input");
  await app.type("id:tui-composer-input", "/memory");
  await app.keyboard.press("enter");
  await app.waitFor("id:tui-memory-a");
  await app.waitFor("text:记忆 · 全局记忆");
  await app.keyboard.press("right");
  await app.waitFor("text:暂无记忆");
  await app.keyboard.press("left");
  await app.waitFor("id:tui-memory-a");
  await app.keyboard.press("enter");
  await app.waitFor("text:A 采纳 · I 忽略");
  await app.keyboard.press("a");
  await app.waitFor("id:tui-memory-a");
  await app.keyboard.press("enter");
  await app.waitFor("text:A 停用");
  await app.keyboard.press("escape");
  await app.keyboard.press("escape");
  await app.waitFor("id:tui-memory", { state: "gone" });
});

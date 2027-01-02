import { expect, open, test } from "nsh/test";

test("terminal: /mcp edits the current revision and closes when connectors disappear", async () => {
  const app = await open("./manager.fixture.tsx", { width: 80 * 8, height: 35 * 16 });
  const input = "id:tui-composer-input";
  await app.waitFor(input);
  await app.type(input, "/mcp");
  await app.keyboard.press("enter");
  await app.waitFor("id:tui-mcp-scene");
  await app.waitFor("text:[A] Add");
  await app.keyboard.press("a");
  await app.waitFor("id:tui-manager-name");
  await app.type("id:tui-manager-name", "Updated");
  await app.type("id:tui-manager-commandOrUrl", "https://example.invalid/mcp");
  await app.keyboard.press("ctrl+s");
  await app.waitFor("text:❯ Updated");
  await app.keyboard.press("ctrl+shift+4");
  await app.waitFor(input);
  expect(app.shows("id:tui-mcp-scene")).toBe(false);
});

test("terminal: the plugins panel offers MCP only while connectors are active", async () => {
  const app = await open("./manager.fixture.tsx", { width: 94 * 8, height: 36 * 16 });
  await app.waitFor("id:tui-composer-input");
  await app.keyboard.press("ctrl+b");
  await app.waitFor("id:tui-panel-more");
  await app.press("id:tui-panel-more");
  await app.waitFor("id:tui-panel-tab-plugins");
  await app.press("id:tui-panel-tab-plugins");
  const tab = "id:tui-plugin-group-mcp";
  await app.waitFor(tab);
  await app.press(tab);
  await app.waitFor("text:[Configure MCP…]");
  await app.keyboard.press("ctrl+shift+4");
  await app.waitUntil(() => !app.shows(tab));
  expect(app.shows("text:[Configure MCP…]")).toBe(false);
  await app.keyboard.press("ctrl+shift+4");
  await app.waitFor(tab);
  expect(app.count(tab)).toBe(1);
  await app.press(tab);
  await app.press("text:[Configure MCP…]");
  await app.waitFor("id:tui-mcp-scene");
  await app.keyboard.press("escape");
  await app.waitFor("id:tui-composer-input");
});

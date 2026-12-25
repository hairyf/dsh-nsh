import { expect, open, test, type App } from "nsh/test";

type Cell = { symbol: string; bg: string };

// Test the terminal's painted cells: a headless tree cannot reveal that a
// container's press handler has highlighted the entire pane on mouse move.
async function screen(app: App) {
  const frame = JSON.parse(new TextDecoder().decode(await app.screenshot()));
  expect(frame.format).toBe("nsh-tui-cells");
  return frame.rows as Cell[][];
}

async function expectLocalHover(app: App, target: string) {
  const before = await screen(app);
  await app.hover(target);
  const after = await screen(app);
  // The old and new controls can each have a single highlighted line.
  const changed = after.filter((row, y) => row.some((cell, x) => cell.bg !== before[y][x].bg));
  expect(changed.length <= 2).toBe(true);
}

for (const columns of [80, 120]) {
  test(`terminal: ${columns} columns, startup and editable prompt`, async () => {
    const app = await open("./app.tsx", {width: 8 * columns, height: 16 * 35});
    await app.waitFor("id:tui-root");
    await app.waitFor("id:tui-launchpad-input");
    expect(app.shows("id:tui-wordmark")).toBe(true);
    expect(app.shows("id:tui-whale")).toBe(false);
    await expectLocalHover(app, "id:tui-wordmark");
    await expectLocalHover(app, "id:tui-launchpad-input");
    await app.type("id:tui-launchpad-input", "draft only");
    expect(app.value("id:tui-launchpad-input")).toBe("draft only");
    expect(app.shows("id:tui-split-panel")).toBe(false);
    await app.keyboard.press("ctrl+n");
    await app.waitFor("id:tui-welcome-tip");
    await app.waitFor("id:tui-welcome-more");
    const rows = (await screen(app)).map(row => row.map(cell => cell.symbol).join(""));
    // Each wide glyph can leave a blank continuation cell in the grid.
    const tip = rows.findIndex(row => /Tip: |提\s*示\s*：/.test(row));
    expect(tip >= 0).toBe(true);
    expect(rows.findIndex(row => row.includes("/tips "))).toBe(tip + 1);
    await expectLocalHover(app, "id:tui-chat-pane");
    await expectLocalHover(app, "id:tui-welcome-tip");
  });
}

test("terminal: command click opens help, Tab completes and Shift+Enter carries the draft", async () => {
  const app = await open("./app.tsx", {width: 640, height: 560});
  const input = "id:tui-launchpad-input";
  await app.waitFor(input);
  await app.type(input, "/hel");
  await app.waitFor("id:tui-launchpad-command-help");
  await app.press("id:tui-launchpad-command-help");
  await app.waitFor("id:tui-overlay");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tui-overlay"));
  await app.type(input, "/hel");
  await app.keyboard.press("tab");
  expect(app.value(input)).toBe("/help ");
  await app.keyboard.press("shift+enter");
  await app.waitFor("id:tui-composer-input");
  expect(app.value("id:tui-composer-input")).toBe("/help \n");
});

test("terminal: multiline handoff keeps the insertion point", async () => {
  const app = await open("./app.tsx", {width: 640, height: 560});
  const input = "id:tui-launchpad-input";
  await app.waitFor(input);
  await app.type(input, "abcd");
  await app.keyboard.press("left");
  await app.keyboard.press("left");
  await app.keyboard.press("shift+enter");
  await app.waitFor("id:tui-composer-input");
  await app.keyboard.press("x");
  expect(app.value("id:tui-composer-input")).toBe("ab\nxcd");
});

test("terminal: help closes without losing launchpad input", async () => {
  const app = await open("./app.tsx", {width: 640, height: 560});
  const input = "id:tui-launchpad-input";
  await app.waitFor(input);
  await app.type(input, "保留草稿");
  await app.keyboard.press("ctrl+/");
  await app.waitFor("id:tui-overlay");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tui-overlay"));
  expect(app.value(input)).toBe("保留草稿");
});

test("terminal: narrow chat editor preserves draft on Escape", async () => {
  const app = await open("./app.tsx", {width: 640, height: 560});
  await app.waitFor("id:tui-launchpad-input");
  await app.keyboard.press("ctrl+n");
  const input = "id:tui-composer-input";
  await app.waitFor(input);
  await app.type(input, "draft only");
  expect(app.value(input)).toBe("draft only");
  await app.keyboard.press("ctrl+shift+e");
  await app.waitFor("id:tui-prompt-editor");
  await app.keyboard.press("escape");
  await app.waitFor("id:tui-prompt-line");
  expect(app.value(input)).toBe("draft only");
  expect(app.shows("id:tui-split-panel")).toBe(false);
});

test("terminal: wide panel focus, zoom and close", async () => {
  const app = await open("./app.tsx", {width: 960, height: 560});
  await app.waitFor("id:tui-launchpad-input");
  await app.keyboard.press("ctrl+n");
  await app.waitFor("id:tui-composer-input");
  await app.waitFor("id:tui-welcome");
  expect(app.shows("id:tui-whale")).toBe(false);
  await app.keyboard.press("ctrl+b");
  await app.waitFor("id:tui-split-panel");
  await expectLocalHover(app, "id:tui-split-panel");
  await app.keyboard.press("4");
  const btw = "id:tui-panel-btw-input";
  await app.waitFor(btw);
  await app.type(btw, "ab");
  await app.keyboard.press("left");
  await app.keyboard.press("x");
  expect(app.value(btw)).toBe("axb");
  await app.keyboard.press("right");
  expect(app.shows(btw)).toBe(true);
  await app.keyboard.press("right");
  await app.waitUntil(() => !app.shows(btw));
  await app.keyboard.press("4");
  await app.waitFor(btw);
  await app.type(btw, "ab");
  await app.keyboard.press("shift+left");
  await app.waitUntil(() => !app.shows(btw));
  await app.keyboard.press("alt+z");
  await app.waitFor("[−]");
  await expectLocalHover(app, "id:tui-panel-next");
  // A down/up pair on selectable blank space, not a press on a button.
  await app.drag("id:tui-chat-pane", { x: 0, y: 0 });
  await app.keyboard.press("a");
  expect(app.value("id:tui-composer-input")).toBe("a");
  await app.keyboard.press("backspace");
  await app.keyboard.press("ctrl+b");
  await app.keyboard.press("ctrl+b");
  await app.waitUntil(() => !app.shows("id:tui-split-panel"));
  await app.type("id:tui-composer-input", "/hel");
  await app.waitFor("id:tui-slash-palette");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tui-slash-palette"));
});

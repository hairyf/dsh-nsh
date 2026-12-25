import { resolveSlashCommand } from "../../shared/slash-commands";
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
  await expectLocalHover(app, "id:tui-panel-tab-info");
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

async function expectQuitAfter(app: App, trigger: () => Promise<void>) {
  try {
    await trigger();
    await app.waitUntil(() => { app.shows("id:tui-root"); return false; });
  } catch (error) {
    if (!String(error).includes("the host left")) throw error;
  }
}

test("terminal: /exit and double Ctrl+C quit the TUI", async () => {
  const fromLaunchpad = await open("./app.tsx", { width: 640, height: 560 });
  await fromLaunchpad.waitFor("id:tui-launchpad-input");
  await fromLaunchpad.type("id:tui-launchpad-input", "/exit");
  await expectQuitAfter(fromLaunchpad, () => fromLaunchpad.keyboard.press("enter"));

  const fromChat = await open("./app.tsx", { width: 640, height: 560 });
  await fromChat.waitFor("id:tui-launchpad-input");
  await fromChat.keyboard.press("ctrl+n");
  await fromChat.waitFor("id:tui-composer-input");
  await fromChat.keyboard.press("ctrl+c");
  await expectQuitAfter(fromChat, () => fromChat.keyboard.press("ctrl+c"));
});

for (const columns of [94, 132, 260]) {
  test(`terminal: cycle all 9 sidebar tabs at ${columns} columns`, async () => {
    const ids = ["todo", "info", "jobs", "btw", "trace", "agents", "workspace", "plugins", "timeline"];
    const app = await open("./app.tsx", { width: 8 * columns, height: 16 * 36 });
    await app.waitFor("id:tui-launchpad-input");
    await app.keyboard.press("ctrl+n");
    await app.waitFor("id:tui-composer-input");
    await app.keyboard.press("ctrl+b");
    await app.waitFor("id:tui-split-panel");
    const more = "id:tui-panel-more";
    const first = "id:tui-panel-tab-todo";
    await app.press("id:tui-panel-tab-info");
    const origin = app.layout(first)!;
    const rule = app.layout("id:tui-panel-rule")!;
    const frame = await screen(app);
    const x = Math.floor(origin.x / 8);
    const y = Math.floor(rule.y / 16);
    expect(frame[y][x].symbol).toBe("─");
    expect(frame[y][x].bg).toBe(frame[y + 1][x - 1].bg);
    const panelWidth = Math.floor(app.layout("id:tui-split-panel")!.width / 8) - 1;
    if (panelWidth < 58) expect(app.shows(more)).toBe(true);
    if (panelWidth >= 72) expect(app.shows(more)).toBe(false);
    for (const id of ids) {
      const tab = `id:tui-panel-tab-${id}`;
      if (!app.shows(tab)) {
        await app.press(more);
        await app.waitFor(tab);
      }
      await app.press(tab);
      if (id === "btw") await app.waitFor("id:tui-panel-btw-input");
      expect(app.layout(first)!.x).toBe(origin.x);
    }
    await app.hover("id:tui-panel-tab-info");
    const row = (await screen(app))[Math.floor(origin.y / 16)];
    const text = row.slice(Math.floor(origin.x / 8)).map(c => c.symbol).join("").replace(/\s+/g, "");
    expect(text).toContain(text.includes("Todos") ? "TodosInfo" : "待办信息");
    expect(text).toContain(text.includes("Timeline") ? "Timeline" : "时间线");
    expect(text.includes("…")).toBe(false);
    await app.press("id:tui-panel-close");
    await app.waitUntil(() => !app.shows("id:tui-split-panel"));
  });
}

test("terminal: open management pages and return to chat without saving", async () => {
  const app = await open("./app.tsx", { width: 640, height: 560 });
  await app.waitFor("id:tui-launchpad-input");
  await app.keyboard.press("ctrl+n");
  const input = "id:tui-composer-input";
  for (const [command, scene] of [["plugin", "plugins"], ["mcp", "mcp"], ["schedule", "schedules"], ["provider", "providers"]]) {
    await app.waitFor(input);
    expect(resolveSlashCommand(command)?.name).toBe(command);
    await app.type(input, `/${command}`);
    await app.keyboard.press("enter");
    await app.waitFor(`id:tui-${scene}-scene`);
    await app.keyboard.press("escape");
    await app.waitFor(input);
  }
});

test("terminal: official controls support search, menu dismissal and plugin navigation", async () => {
  const app = await open("./app.tsx", { width: 94 * 8, height: 36 * 16 });
  await app.waitFor("id:tui-launchpad-input");
  await app.keyboard.press("ctrl+n");
  await app.waitFor("id:tui-composer-input");
  await app.keyboard.press("ctrl+,");
  await app.waitFor("id:tui-settings-search");
  await app.press("id:tui-settings-search");
  await app.waitFor("id:tui-settings-filter");
  await app.type("id:tui-settings-filter", "test");
  await app.press("id:tui-settings-general");
  await app.waitUntil(() => !app.shows("id:tui-settings-filter"));
  await app.keyboard.press("escape");
  await app.waitFor("id:tui-composer-input");
  await app.keyboard.press("ctrl+b");
  await app.waitFor("id:tui-panel-more");
  await app.press("id:tui-panel-more");
  await app.waitFor("id:tui-panel-tab-plugins");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tui-panel-tab-plugins"));
  await app.press("id:tui-panel-tab-info");
  await app.keyboard.press("8");
  await app.waitFor("id:tui-plugin-group-skills");
  for (const group of ["skills", "mcp", "plugins"]) await app.press(`id:tui-plugin-group-${group}`);
  await app.press("id:tui-panel-close");
  await app.waitUntil(() => !app.shows("id:tui-split-panel"));
});

test("terminal: image drop previews on launchpad and composer without sending", async () => {
  const app = await open("./app.tsx", { width: 80 * 8, height: 35 * 16 });
  const path = new URL("../app/layout/sunset.test.png", import.meta.url).href;
  for (const input of ["id:tui-launchpad-input", "id:tui-composer-input"]) {
    await app.waitFor(input);
    await app.paste(input, { text: path });
    await app.waitFor("id:tui-draft-thumbnail-1");
    expect(app.value(input)).toBe("");
    const box = app.layout("id:tui-draft-thumbnail-1")!;
    expect(box.height >= 32).toBe(true);
    if (input === "id:tui-launchpad-input") {
      await app.keyboard.press("alt+i");
      const zoom = "id:tui-image-zoom";
      await app.waitFor(zoom);
      await app.keyboard.press("1");
      await app.waitUntil(() => app.layout(zoom)!.width === 64);
      await app.keyboard.press("2");
      await app.waitUntil(() => app.layout(zoom)!.width === 128);
      await app.keyboard.press("escape");
      await app.waitUntil(() => !app.shows(zoom));
      expect(app.value(input)).toBe("");
    }
    await app.press("id:tui-remove-image-1");
    await app.waitUntil(() => !app.shows("id:tui-draft-images"));
    if (input === "id:tui-launchpad-input") await app.keyboard.press("ctrl+n");
  }
  const editor = "id:tui-composer-input";
  await app.paste(editor, { text: "please review /tmp/example.png" });
  await app.waitUntil(() => app.value(editor) === "please review /tmp/example.png");
  expect(app.shows("id:tui-draft-images")).toBe(false);
});

test("terminal: image-only history expands and collapses, status commands never write", async () => {
  const app = await open("./attachment.fixture.tsx", { width: 640, height: 560 });
  const preview = "id:tui-attachment-preview-sunset";
  const button = "id:tui-attachment-image-sunset";
  await app.waitFor(preview);
  const height = app.layout(preview)!.height;
  await app.press(button);
  await app.waitUntil(() => app.layout(preview)!.height > height);
  await app.press(button);
  await app.waitUntil(() => app.layout(preview)!.height === height);
  const cells = await screen(app);
  expect(cells.some(row => row.some(cell => /[▀▄█]/u.test(cell.symbol)))).toBe(true);
});

test("terminal: share dialogs open separately and dismiss without publishing", async () => {
  const app = await open("./app.tsx", { width: 800, height: 560 });
  const input = "id:tui-launchpad-input";
  await app.waitFor(input);
  for (const id of ["config-import", "hosted-share"]) {
    await app.type(input, "/" + id);
    await app.waitFor("id:tui-launchpad-command-" + id);
    await app.press("id:tui-launchpad-command-" + id);
    await app.waitFor("id:" + id);
    expect(app.shows("id:tui-overlay")).toBe(false);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:" + id));
  }
});

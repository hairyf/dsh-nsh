import { resolveSlashCommand } from "../shared/slash-commands";
import { expect, open, test, type App } from "nsh/test";

type Cell = { symbol: string; bg: string };

test("terminal can switch either download source while installing DSH", async () => {
  const app = await open("./shell.fixture.tsx", {
    width: 80 * 8,
    height: 24 * 16,
    host: { params: { installing: true } },
  });
  await app.waitFor("id:tui-launchpad-runtime");
  await app.type("id:tui-launchpad-input", "my notes");
  await app.keyboard.press("alt+m");
  await app.waitFor("text:Installing DSH on this computer");
  await app.waitFor("text:Downloading DSH dependencies · 3 packages downloaded");
  await app.keyboard.press("m");
  await app.waitFor("text:DSH 0.4.0-rc.1 · npmmirror (China)");
  await app.keyboard.press("n");
  await app.waitFor("text:DSH 0.4.0-rc.1 · Official npm");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tui-engine-recovery"));
  expect(app.value("id:tui-launchpad-input")).toBe("my notes");
});

// Test the terminal's painted cells: a headless tree cannot reveal that a
// container's press handler has highlighted the entire pane on mouse move.
async function screen(app: App) {
  const frame = JSON.parse(new TextDecoder().decode(await app.screenshot()));
  expect(frame.format).toBe("nsh-tui-cells");
  return frame.rows as Cell[][];
}

async function expectLocalHover(app: App, ...targets: string[]) {
  // Each painted frame doubles as the baseline for the next pointer move.
  const initial = await screen(app);
  let before = initial;
  for (const target of targets) {
    await app.hover(target);
    const after = await screen(app);
    // The old and new controls can each have a single highlighted line.
    const changed = after.filter((row, y) => row.some((cell, x) => cell.bg !== before[y][x].bg));
    expect(changed.length <= 2).toBe(true);
    before = after;
  }
  return initial;
}

test("terminal: Ctrl+A, copy and paste work in Home and chat before runtime readiness", async () => {
  const app = await open("./prompt/clipboard.fixture.tsx", { width: 80 * 8, height: 35 * 16 });
  for (const input of ["id:tui-launchpad-input", "id:tui-composer-input"]) {
    await app.waitFor(input);
    const sample = input.endsWith("launchpad-input") ? "Home 工作区" : "Chat 会话";
    await app.type(input, sample);
    await app.keyboard.press("ctrl+a");
    await app.keyboard.press("ctrl+c");
    expect(app.value(input)).toBe(sample);
    await app.keyboard.press("end");
    await app.keyboard.press("ctrl+v");
    await app.waitUntil(() => app.value(input) === sample + sample);
    await app.keyboard.press("ctrl+a");
    await app.keyboard.press("x");
    expect(app.value(input)).toBe("x");
    await app.keyboard.press("ctrl+c");
    expect(app.value(input)).toBe("");
    if (input === "id:tui-launchpad-input") await app.keyboard.press("ctrl+n");
  }
  await app.press("id:tui-welcome-open");
  await app.waitFor("id:tui-launchpad-input");
}, 60_000);

test("terminal: /connect starts a cold gateway and copies the full pairing link privately", async () => {
  const app = await open("./prompt/clipboard.fixture.tsx", {
    width: 80 * 8,
    height: 24 * 16,
    host: { params: { chat: true } },
  });
  const input = "id:tui-composer-input";
  await app.waitFor(input);
  await app.type(input, "/connect");
  await app.keyboard.press("enter");
  await app.waitFor("id:tui-devices-scene");
  await app.keyboard.press("p");
  await app.waitFor("text:配对链接已复制");
  const cells = (await screen(app))
    .flat()
    .map((cell) => cell.symbol)
    .join("");
  expect(cells.includes("dnsh://pair")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitFor(input);
  await app.keyboard.press("ctrl+v");
  await app.waitUntil(() => app.value(input) === "dnsh://pair?v=1&k=fixture&s=sample");
});

test("terminal: chat startup keeps the model in one clickable location and opens Home from the wordmark", async () => {
  const app = await open("./prompt/clipboard.fixture.tsx", {
    width: 100 * 8,
    height: 30 * 16,
    host: { params: { chat: true } },
  });
  await app.waitFor("id:tui-status-model");
  await app.hover("id:tui-status-model");
  const lines = (await screen(app)).map((row) =>
    row
      .map((cell) => cell.symbol)
      .join("")
      .trim(),
  );
  expect(lines.filter((line) => line.includes("NearToken / DeepSeek V4.1 Flash")).length).toBe(1);
  expect(lines.some((line) => line.includes("/model"))).toBe(true);
  expect(lines.some((line) => line.includes("magpie") || line.includes("default-workspace"))).toBe(
    false,
  );
  await app.press("text:NearToken / DeepSeek V4.1 Flash");
  await app.waitFor("id:tui-overlay");
  await app.keyboard.press("escape");
  await app.press("id:tui-welcome-open");
  await app.waitFor("id:tui-launchpad-input");
});

for (const columns of [80, 120]) {
  test(`terminal: ${columns} columns, startup and editable prompt`, async () => {
    const app = await open("./shell.fixture.tsx", { width: 8 * columns, height: 16 * 35 });
    await app.waitFor("id:tui-root");
    await app.waitFor("id:tui-launchpad-input");
    expect(app.shows("id:tui-wordmark")).toBe(true);
    expect(app.shows("id:tui-whale")).toBe(false);
    await expectLocalHover(app, "id:tui-wordmark", "id:tui-launchpad-input");
    await app.type("id:tui-launchpad-input", "draft only");
    expect(app.value("id:tui-launchpad-input")).toBe("draft only");
    expect(app.shows("id:tui-split-panel")).toBe(false);
    await app.keyboard.press("ctrl+n");
    await app.waitFor("id:tui-welcome-tip");
    await app.waitFor("id:tui-welcome-more");
    const welcome = await expectLocalHover(app, "id:tui-chat-pane", "id:tui-welcome-tip");
    const rows = welcome.map((row) => row.map((cell) => cell.symbol).join(""));
    // Each wide glyph can leave a blank continuation cell in the grid.
    const tip = rows.findIndex(row => /Tip: |提\s*示\s*：/.test(row));
    expect(tip >= 0).toBe(true);
    expect(rows.findIndex(row => row.includes("/tips "))).toBe(tip + 1);
  });
}

test("terminal: command click opens help, Tab completes and Shift+Enter carries the draft", async () => {
  const app = await open("./shell.fixture.tsx", { width: 640, height: 560 });
  const input = "id:tui-launchpad-input";
  await app.waitFor(input);
  await app.type(input, "/hel");
  await app.waitFor("id:tui-launchpad-command-help");
  await app.keyboard.press("enter");
  expect(app.value(input)).toBe("/help ");
  await app.keyboard.press("backspace");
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
  const app = await open("./shell.fixture.tsx", { width: 640, height: 560 });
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
  const app = await open("./shell.fixture.tsx", { width: 640, height: 560 });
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
  const app = await open("./shell.fixture.tsx", { width: 640, height: 560 });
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
  const app = await open("./shell.fixture.tsx", { width: 960, height: 560 });
  await app.waitFor("id:tui-launchpad-input");
  await app.keyboard.press("ctrl+n");
  await app.waitFor("id:tui-composer-input");
  await app.waitFor("id:tui-welcome");
  expect(app.shows("id:tui-whale")).toBe(false);
  await app.keyboard.press("ctrl+b");
  await app.waitFor("id:tui-split-panel");
  await expectLocalHover(app, "id:tui-split-panel");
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
  await app.keyboard.press("enter");
  expect(app.value("id:tui-composer-input")).toBe("/help ");
  await app.keyboard.press("backspace");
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
  const fromLaunchpad = await open("./shell.fixture.tsx", {
    width: 640,
    height: 560,
    host: { params: { installing: true } },
  });
  await fromLaunchpad.waitFor("id:tui-launchpad-input");
  await fromLaunchpad.type("id:tui-launchpad-input", "/exit");
  await expectQuitAfter(fromLaunchpad, () => fromLaunchpad.keyboard.press("enter"));

  const fromChat = await open("./shell.fixture.tsx", { width: 640, height: 560 });
  await fromChat.waitFor("id:tui-launchpad-input");
  await fromChat.keyboard.press("ctrl+n");
  await fromChat.waitFor("id:tui-composer-input");
  await fromChat.keyboard.press("ctrl+c");
  await expectQuitAfter(fromChat, () => fromChat.keyboard.press("ctrl+c"));
});



test("terminal: open management pages and return to chat without saving", async () => {
  const app = await open("./shell.fixture.tsx", { width: 640, height: 560 });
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
  const app = await open("./shell.fixture.tsx", { width: 94 * 8, height: 36 * 16 });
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
  // Installed extensions can change the numeric shortcut for the plugins panel.
  await app.press("id:tui-panel-more");
  await app.waitFor("id:tui-panel-tab-plugins");
  await app.press("id:tui-panel-tab-plugins");
  await app.waitUntil(() => !app.shows("id:tui-panel-tab-plugins"));
  await app.waitFor("id:tui-plugin-group-skills");
  for (const group of ["skills", "mcp", "plugins"]) await app.press(`id:tui-plugin-group-${group}`);
  await app.press("id:tui-panel-close");
  await app.waitUntil(() => !app.shows("id:tui-split-panel"));
});

test("terminal: image drop previews on launchpad and composer without sending", async () => {
  const app = await open("./shell.fixture.tsx", { width: 80 * 8, height: 35 * 16 });
  const path = new URL("../app/tests/sunset.test.png", import.meta.url).href;
  for (const input of ["id:tui-launchpad-input", "id:tui-composer-input"]) {
    await app.waitFor(input);
    await app.paste(input, { text: path });
    await app.waitFor("id:tui-draft-thumbnail-1");
    expect(app.value(input)).toBe("");
    const box = app.layout("id:tui-draft-thumbnail-1")!;
    expect(box.height >= 32).toBe(true);
    const zoom = "id:tui-image-zoom";
    await app.keyboard.press("alt+i");
    await app.waitFor(zoom);
    // The preview owns the keyboard, even if the prompt binds the same keys.
    await app.keyboard.press("alt+delete");
    expect(app.shows(zoom)).toBe(true);
    await app.keyboard.press("ctrl+n");
    expect(app.shows(zoom)).toBe(true);
    if (input === "id:tui-launchpad-input") {
      await app.keyboard.press("1");
      await app.waitUntil(() => app.layout(zoom)!.width === 64);
      await app.keyboard.press("2");
      await app.waitUntil(() => app.layout(zoom)!.width === 128);
    }
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows(zoom));
    expect(app.value(input)).toBe("");
    expect(app.shows("id:tui-draft-thumbnail-1")).toBe(true);
    await app.press("id:tui-inspect-draft-1");
    await app.waitFor(zoom);
    await app.keyboard.press("ctrl+c");
    await app.waitUntil(() => !app.shows(zoom));
    expect(app.shows("id:tui-draft-thumbnail-1")).toBe(true);
    await app.press("id:tui-remove-image-1");
    await app.waitUntil(() => !app.shows("id:tui-draft-images"));
    if (input === "id:tui-launchpad-input") await app.keyboard.press("ctrl+n");
    else {
      await app.paste(input, { text: path });
      await app.waitFor("id:tui-draft-thumbnail-1");
      await app.keyboard.press("alt+delete");
      await app.waitUntil(() => !app.shows("id:tui-draft-images"));
    }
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
  await app.press("id:tui-inspect-image-sunset");
  await app.waitFor("id:tui-image-zoom");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:tui-image-zoom"));
  expect(app.layout(preview)!.height).toBe(height);
  await app.press(button);
  await app.waitUntil(() => app.layout(preview)!.height > height);
  await app.press(button);
  await app.waitUntil(() => app.layout(preview)!.height === height);
  const cells = await screen(app);
  expect(cells.some(row => row.some(cell => /[▀▄█]/u.test(cell.symbol)))).toBe(true);
});

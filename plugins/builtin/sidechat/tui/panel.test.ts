import { expect, open, test, type App } from "nsh/test";

type Cell = { symbol: string; bg: string };

// Test the terminal's painted cells: a headless tree cannot reveal that a
// container's press handler has highlighted the entire pane on mouse move.
async function screen(app: App) {
  const frame = JSON.parse(new TextDecoder().decode(await app.screenshot()));
  expect(frame.format).toBe("nsh-tui-cells");
  return frame.rows as Cell[][];
}

test("terminal: side chat editing and panel navigation", async () => {
  const app = await open("./panel.fixture.tsx", {width: 960, height: 560});
  await app.waitFor("id:tui-launchpad-input");
  await app.keyboard.press("ctrl+n");
  await app.waitFor("id:tui-composer-input");
  await app.waitFor("id:tui-welcome");
  expect(app.shows("id:tui-whale")).toBe(false);
  await app.keyboard.press("ctrl+b");
  await app.waitFor("id:tui-split-panel");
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
});

for (const columns of [94, 132, 260]) {
  test(`terminal: cycle all 9 sidebar tabs at ${columns} columns`, async () => {
    const ids = [
      "todo",
      "info",
      "jobs",
      "plugin:btw",
      "trace",
      "agents",
      "workspace",
      "plugins",
      "plugin:timeline",
    ];
    const app = await open("./panel.fixture.tsx", { width: 8 * columns, height: 16 * 36 });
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
      const overflow = !app.shows(tab);
      if (overflow) {
        await app.press(more);
        await app.waitFor(tab);
      }
      await app.press(tab);
      // Wait for the previous menu to unmount before locating the next tab.
      if (overflow) await app.waitUntil(() => !app.shows(tab));
      if (id === "plugin:btw") await app.waitFor("id:tui-panel-btw-input");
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

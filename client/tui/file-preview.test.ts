import { expect, open, test } from "nsh/test";

for (const columns of [80, 120]) {
  test("terminal: preview and remove a draft file at " + columns + " columns", async () => {
    const app = await open("./file-preview.fixture.tsx", { width: columns * 8, height: 560, host: { params: { draft: true } } });
    const draft = "id:tui-composer-input";
    await app.waitFor(draft);
    await app.type(draft, "draft caption");
    await app.press("id:tui-preview-draft-1");
    await app.waitFor("Unsent draft");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:tui-file-preview"));
    expect(app.value(draft)).toBe("draft caption");
    if (columns === 120) {
      await app.press("id:tui-preview-draft-1");
      await app.waitFor("Unsent draft");
    }
    await app.press("id:tui-remove-image-1");
    await app.waitUntil(() => !app.shows("id:tui-draft-images") && !app.shows("id:tui-file-preview"));
    expect(app.value(draft)).toBe("draft caption");
  });

  test(`terminal: document preview and return at ${columns} columns`, async () => {
    const app = await open("./file-preview.fixture.tsx", { width: columns * 8, height: 560 });
    const draft = "id:tui-composer-input";
    await app.waitFor(draft);
    await app.type(draft, "keep this");
    await app.press("id:tui-attachment-file-resume");
    await app.waitFor("Document resume");
    const panel = app.layout("id:tui-split-panel")!;
    expect(panel.x + panel.width).toBe(columns * 8);
    expect(panel.x === 0).toBe(columns === 80);
    const frame = JSON.parse(new TextDecoder().decode(await app.screenshot()));
    const lines = frame.rows.map((row: { symbol: string }[]) => row.map(cell => cell.symbol).join(""));
    expect(lines.join("\n")).toContain("Document resume");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:tui-split-panel"));
    expect(app.value(draft)).toBe("keep this");
    await app.press("id:tui-attachment-file-retry");
    await app.waitFor("id:tui-file-retry");
    await app.press("id:tui-file-retry");
    await app.waitFor("Document retry");
    await app.press("id:tui-file-back");
    await app.press("id:tui-attachment-file-slow");
    await app.waitFor("Loading file…");
    await app.press("id:switch");
    await app.waitUntil(() => !app.shows("id:tui-file-preview"));
    expect(app.shows("Document slow")).toBe(false);
  });
}

test("terminal: workspace files open in the same panel and return to the list", async () => {
  const app = await open("./file-preview.fixture.tsx", { width: 960, height: 560, host: { params: { workspace: true } } });
  await app.waitFor("[Files]");
  await app.press("[Files]");
  await app.keyboard.press("enter");
  await app.waitFor("Budget │ 42");
  expect(app.shows("Preview truncated")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("[Workspaces]");
  expect(app.shows("Budget │ 42")).toBe(false);
  await app.keyboard.press("enter");
  await app.waitFor("Budget │ 42");
});

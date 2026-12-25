import assert from "node:assert/strict";
import { test } from "bun:test";
import { filterSettings, settingLines, settingRows, windowStart } from "../../apps/tui/pages/settings-model.ts";

const prefs = {
  lang: "zh-CN", colorScheme: "system", diffLayout: "auto", scrollGutter: "timeline", mathRendering: "auto",
  sidePanel: { open: false, splitEnabled: true, ratio: .32, activePanel: "trace" },
  statusBar: { compact: false, model: true, cacheScope: "both" },
};
const runtime = { phase: "ready", connected: true, lastError: null, dshVersion: "1" };
const rows = settingRows(prefs, runtime);

test("settings cycle choices both ways and preserve nested siblings", () => {
  function change(id, step = 1) {
    const row = rows.find(r => r.id === id);
    assert.ok(row && row.kind !== "action");
    return row.patch(step);
  }
  assert.equal(rows.find(row => row.id === "colorScheme")?.label, "图形界面配色");
  assert.deepEqual(change("colorScheme", -1), { colorScheme: "dark" });
  assert.deepEqual(change("colorScheme"), { colorScheme: "light" });
  assert.deepEqual(change("sidePanel.ratio"), { sidePanel: { ...prefs.sidePanel, ratio: .35 } });
  assert.deepEqual(change("sidePanel.open"), { sidePanel: { ...prefs.sidePanel, open: true } });
  assert.deepEqual(change("statusBar.cacheScope", -1), { statusBar: { ...prefs.statusBar, cacheScope: "session" } });
  assert.deepEqual(change("statusBar.model"), { statusBar: { ...prefs.statusBar, model: false } });
  assert.equal(prefs.statusBar.model, true);
  assert.equal(rows.some(row => row.id === "retry"), false);
  assert.equal(settingRows(prefs, { ...runtime, connected: false }).at(-1)?.id, "retry");
});

test("settings search supports both languages and never makes a heading selectable", () => {
  assert.deepEqual(filterSettings(rows, "  STATUSBAR   模型 ").map(row => row.id), ["statusBar.model"]);
  assert.equal(filterSettings(rows, "侧栏").length, 3);
  assert.deepEqual(settingLines(filterSettings(rows, "nothing-matches")), []);
  const lines = settingLines(rows);
  assert.equal(new Set(lines.map(line => line.key)).size, lines.length);
  assert.deepEqual(lines.filter(line => line.index >= 0).map(line => line.key), rows.map(row => row.id));
  for (const size of [1, 2, 7, 20, 100]) {
    let start = 0;
    for (const row of [...lines, ...lines.slice().reverse()]) {
      if (row.index < 0) continue;
      const focus = lines.indexOf(row);
      start = windowStart(start, focus, size, lines.length);
      assert.ok(focus >= start && focus < start + size);
    }
    assert.equal(start, size === 1 ? 1 : 0);
  }
});

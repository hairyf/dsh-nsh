import assert from "node:assert/strict";
import { test } from "bun:test";
import { cellWidth } from "../../tui/utils/cells.ts";
import { SPLASH_TITLE, splashFrame, splashWordmark } from "../../tui/pages/launchpad-fonts.ts";
import { resolveWelcomeLayout, welcomeInfo } from "../../tui/pages/welcome-model.ts";
import {
  actionRightEdge, cardColumns, cardEdges, collapseToSingleLine, commandWindow, fitActions, fitParamParts,
  launchpadActions, launchpadRing, PARAM_SEPARATOR, resolveLaunchpadLayout, startupScene,
} from "../../tui/pages/launchpad-model.ts";

test("minimal mode and disabled launchpad both start in chat", () => {
  assert.equal(startupScene({ minimal: false }), "launchpad");
  assert.equal(startupScene({ launchpad: true, minimal: false }), "launchpad");
  assert.equal(startupScene({ launchpad: true, minimal: false }, true), "chat");
  assert.equal(startupScene({ launchpad: true, minimal: true }), "chat");
  assert.equal(startupScene({ launchpad: false, minimal: false }), "chat");
});

test("both surfaces reserve exactly one five-row DSH NSH mark, including the last kerning cell", () => {
  const { columns, lines, rows } = splashWordmark;
  assert.equal(SPLASH_TITLE, "DSH NSH");
  assert.equal(columns, 44);
  assert.equal(rows, 5);
  assert.equal(lines[0], "██▀▀▄▄ ██▀▀▀▀ ██  ██   ██  ██ ██▀▀▀▀ ██  ██");
  assert.ok(lines.every(row => cellWidth(row) === columns - 1 && row.slice(20, 23) === "   "));
  for (const width of [columns - 1, columns, 80, 120, 196]) {
    assert.equal(resolveLaunchpadLayout(width, 35, true).big, width >= columns);
    assert.equal(resolveWelcomeLayout(width, 35).big, width >= columns);
  }
});

test("launchpad actions and focus use only visible rows, in their visual order", () => {
  const empty = launchpadActions("en", " \n ", false);
  assert.deepEqual(empty.map(a => a.command), ["home", "settings", "help"]);
  const entries = launchpadActions("zh-CN", "  新\n会话👩‍💻123456789", true);
  assert.deepEqual(entries.map(a => a.command), ["continue", "home", "settings", "jobs"]);
  assert.equal(entries[0].label, "继续「新 会话👩‍💻123456…」");
  assert.deepEqual(launchpadRing([{ command: "model", label: "DSH" }], fitActions(empty, 35), "tips", true),
    ["", "model", "home", "tips", "workspace"]);
  assert.deepEqual(launchpadRing([], [], "", false), [""]);
  assert.deepEqual(launchpadRing([], [], "notice", true), ["", "notice", "workspace"]);
});

test("the slash menu follows selection, fits the input card and never crops its title", () => {
  const items = Array.from({ length: 13 }, (_, i) => ({ name: `命令${i}`, description: "说明".repeat(40) }));
  const window = commandWindow(items, 7, 72, 5, "zh-CN");
  assert.equal(window.footer, "↑5 · ↓3");
  assert.equal(window.rows.length, 5);
  assert.ok(window.rows[2].selected && window.rows[2].label.startsWith("❯ 命令7"));
  assert.ok(window.rows.every(row => cellWidth(row.label) <= 68 && row.label.endsWith("…")));
  assert.ok(window.top.startsWith("╭─ 命令 · 共 13 项 ─"));
  assert.equal(cellWidth(window.top), 72);
  assert.equal(cellWidth(window.bottom), 72);
  assert.equal(commandWindow(items, 0, 16, 3, "en").top, cardEdges(16).top);
  assert.equal(commandWindow(items, 12, 16, 3, "en").footer, "↑10");
  assert.equal(cardEdges(6).bottom, "╰────╯");
});

test("command highlight tracks the visible prefix, with usage dimmed even when selected", () => {
  const items = ["model", "plugin/MODE", "other"].map(name => ({ name, usage: "[id]", description: "Pick one" }));
  const { rows } = commandWindow(items, 0, 72, 5, "en", "/mo");
  assert.equal(rows[0].match.trimEnd(), "❯ model");
  assert.equal(rows[0].dim, "[id] ");
  assert.equal(rows[1].match, "MO");
  assert.equal(rows[2].match, "");
  for (const width of [7, 16, 24, 72]) {
    for (const row of commandWindow(items, 0, width, 5, "en", "/mo").rows) {
      assert.equal(row.before + row.match + row.dim + row.description, row.label);
    }
  }
});

test("launchpad paste removes terminal control records and folds line breaks without submitting", () => {
  assert.equal(collapseToSingleLine("\x1b[200~测试\r\n\n👩‍💻\rghi\x1b[201~"), "测试 👩‍💻 ghi");
  assert.equal(collapseToSingleLine("\x1b[31mred\x1b[0m"), "red");
});

test("the centered card caps at 72 cells and actions fit as whole padded labels", () => {
  assert.deepEqual([20, 25, 56, 76, 120].map(cardColumns), [20, 24, 52, 72, 72]);
  assert.equal(actionRightEdge(81), 77);
  const chips = [{ command: "home", label: "会话与工作区" }, { command: "settings", label: "设置" }];
  // 12 + 4 label cells, 4 padding cells, 2 gap cells, 4 outer cells.
  assert.deepEqual(fitActions(chips, 26), chips);
  assert.deepEqual(fitActions(chips, 25), chips.slice(0, 1));
  assert.deepEqual(fitActions(chips, 17), []);
  assert.deepEqual(fitActions([{ command: "x", label: "x".repeat(80) }], 86), []);
});

test("fit long parameters before dropping any and never abbreviate the permission", () => {
  const parts = [
    { command: "model", label: "text-model" }, { command: "effort", label: "High" },
    { command: "preset", label: "测试很长的预设名字 👩‍💻" }, { command: "permission", label: "danger-full-access" },
  ];
  assert.deepEqual(fitParamParts(parts, 90), parts);
  const fitted = fitParamParts(parts, 60);
  assert.equal(fitted[2].full, parts[2].label);
  assert.ok(fitted[2].label.endsWith("…"));
  assert.deepEqual(fitted[3], parts[3]);
  assert.ok(cellWidth(fitted.map(p => p.label).join(PARAM_SEPARATOR)) <= 60);
  assert.deepEqual(fitParamParts(parts, 20), parts.slice(0, 2));
});

test("reduce gaps, tips and actions before shrinking the title or hiding the editor", () => {
  const layout = (rows: number) => resolveLaunchpadLayout(80, rows, true);
  assert.equal(layout(19).heroGap, 2);
  assert.equal(layout(18).tipGap, 1);
  assert.equal(layout(17).actionGap, 1);
  assert.equal(layout(16).actionGap, 0);
  assert.equal(layout(16).showTip, true);
  assert.equal(layout(15).showTip, false);
  assert.equal(layout(14).showActions, true);
  assert.equal(layout(13).showActions, false);
  assert.equal(layout(13).big, true);
  assert.equal(layout(12).big, false);
  assert.deepEqual(layout(27), layout(19));
  assert.equal(resolveLaunchpadLayout(120, 35, true, false, true).hero, false);
  for (const columns of [24, 39, 40, 43, 44, 80, 120, 196]) for (const params of [false, true]) {
    for (const notice of [false, true]) for (let rows = 6; rows <= 45; rows++) {
      const l = resolveLaunchpadLayout(columns, rows, params, notice);
      if (notice) assert.ok(l.showTip);
      const total = 4 + l.footerGap + Number(params) + (l.hero ? 1 + (l.big ? splashWordmark.rows : 1) + l.heroGap : 0)
        + (l.showActions ? 1 + l.actionGap : 0) + (l.showTip ? 1 + l.tipGap : 0);
      assert.ok(total <= rows, `${columns}x${rows} needs ${total} rows`);
    }
  }
});

test("opening particles settle into the same wordmark without changing the prompt's position", () => {
  const first = splashFrame(0);
  assert.notDeepEqual(first.lines, splashWordmark.lines);
  for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
    const frame = splashFrame(progress);
    assert.deepEqual(frame.lines.map(cellWidth), splashWordmark.lines.map(cellWidth));
  }
  assert.deepEqual(splashFrame(1).lines, splashWordmark.lines);
});

test("conversation header uses the full list width and keeps details under a compact title", () => {
  assert.ok(resolveWelcomeLayout(40, 25).details);
  assert.equal(resolveWelcomeLayout(40, 25).height, 7);
  for (const columns of [1, 24, 39, 40, 43, 44, 76, 85, 86, 116, 192]) {
    for (let rows = 1; rows <= 45; rows++) {
      const l = resolveWelcomeLayout(columns, rows);
      assert.ok(l.height <= rows, `${columns}x${rows} needs ${l.height} rows`);
      assert.equal(
        l.height,
        (l.big ? splashWordmark.rows : 1) + (l.details ? 4 : 0) + l.margin * 2,
      );
      if (l.big) assert.ok(l.textColumns >= splashWordmark.columns);
      assert.equal(l.textColumns, columns);
    }
  }
  assert.equal(resolveWelcomeLayout(116, 25).height, 11);
  assert.equal(resolveWelcomeLayout(76, 25).height, 11);
  assert.equal(resolveWelcomeLayout(76, 10).height, 9);
  assert.equal(resolveWelcomeLayout(76, 8).details, false);
});

test("real session fields and the localized /tips link fit in display cells", () => {
  const info = welcomeInfo(72, "zh-CN", "G:/项目", "Shift+Enter 换行");
  assert.equal(info.prefix + info.tip, "提示：Shift+Enter 换行");
  assert.equal(info.more, "/tips 更多技巧");
  assert.equal(info.cwd, "G:/项目");
  const blank = welcomeInfo(72, "en", "", "Shift+Enter inserts a newline");
  assert.equal(blank.more, "/tips more tips");
  const narrow = welcomeInfo(16, "zh-CN", "", "一二三四五");
  assert.equal(narrow.prefix + narrow.tip, "提示：一二三四五");
  assert.equal(narrow.more, "/tips 更多技巧");
  assert.equal(blank.cwd, "");
  for (const lang of ["en", "zh-CN"])
    for (let columns = 1; columns <= 120; columns++) {
      const long = welcomeInfo(columns, lang, "工作区/".repeat(30), "👍".repeat(99));
      for (const text of [long.cwd, long.prefix + long.tip, long.more]) {
        assert.ok(cellWidth(text) <= columns);
      }
    }
});

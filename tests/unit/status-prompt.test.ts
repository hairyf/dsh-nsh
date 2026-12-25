import assert from "node:assert/strict";
import { test } from "bun:test";
import { choiceLabel } from "../../shared/choice-labels.ts";
import { draftOf, nativeEdit, project, replaceSelection, sourceRange } from "../../apps/tui/prompt/editor.ts";
import { cellWidth } from "../../apps/tui/utils/cells.ts";
import { MINIMAL_UI_STATUS_BAR, statusFields } from "../../apps/tui/status/fields.ts";
import { promptDocument, promptEdges, stopTurn } from "../../apps/tui/status/prompt.ts";
import { hasContextUsage } from "../../apps/tui/status/status-metrics.ts";

test("rails fit the chat pane exactly, also after a split or a narrow resize", () => {
  for (const width of [0, 1, 2, 23, 79, 80, 100, 120, 191]) {
    const { top, bottom } = promptEdges(width);
    assert.equal(cellWidth(top), width);
    assert.equal(cellWidth(bottom), width);
    if (width >= 2) {
      assert.match(top, /^╭─*╮$/u);
      assert.match(bottom, /^╰─*╯$/u);
    }
  }
});

test("Editor positions count UTF-16 offsets, not cells, including reversed ranges and empty lines", () => {
  const text = "中👩‍💻e\u0301\n\n界\n";
  const doc = promptDocument(text);
  assert.equal(doc.lines, 4);
  assert.deepEqual(doc.position(6), { line: 0, column: 6 });
  assert.deepEqual(doc.position(text.length), { line: 3, column: 0 });
  for (let start = 0; start <= text.length; ++start) {
    for (let end = start; end <= text.length; ++end) {
      const { anchor, head } = doc.selection({ start, end });
      assert.deepEqual(doc.range({ anchor, head }), { start, end });
      assert.deepEqual(doc.range({ anchor: head, head: anchor }), { start, end });
    }
  }
});

test("folded long paste, multiline editor movement and the next keystroke retain the source", () => {
  const pasted = "第二行🙂\n".repeat(800);
  const draft = replaceSelection(draftOf("a\nZ", 2), pasted, true);
  const visible = project(draft);
  assert.equal(visible.text, "a\n▣Z");
  const doc = promptDocument(visible.text);
  const selection = doc.selection(visible.selection);
  assert.deepEqual(selection.head, { line: 1, column: 1 });
  assert.deepEqual(sourceRange(doc.range(selection), draft.block), draft.selection);
  const edited = nativeEdit(draft, "a\n▣!Z");
  assert.equal(edited.text, `a\n${pasted}!Z`);
  const expanded = promptDocument(edited.text);
  assert.deepEqual(expanded.position(edited.selection.start), { line: 801, column: 1 });
});

const empty = { systemTokens: 0, promptTokens: 0, assistantTokens: 0, thinkingTokens: 0, toolTokens: 0, totalTokens: 0, maxTokens: 64000, percent: 0 };

function fixture() {
  const session = {
    sessionId: "", model: "route/old", effort: "low", cwd: null, permission: "workspace-write", running: false,
    context: { ...empty }, metrics: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheHitRate: 0, costCny: null },
    jobs: [], items: [], goal: { active: false, paused: false, objective: "" },
  };
  const calls = [];
  const store = {
    choiceName: (kind, id) => choiceLabel(kind, id, "zh-CN"),
    activeSessionId: () => session.sessionId || null, transcript: () => session,
    settings: () => ({ lang: "zh-CN", defaultModel: "route/current", defaultEffort: "max", defaultPermission: "workspace-write" }),
    currentModel: () => ({ label: "Catalog display name", provider: "relay", contextWindow: 64000 }),
    runtime: () => ({ phase: "ready" }), workspaces: () => [{ path: "G:\\Projects\\dsh-nsh" }],
    call: (name, params) => calls.push([name, params]), refreshActiveTranscript: () => calls.push("refresh"),
  };
  return { store, session, calls };
}

test("compact footer uses a draft's live route, then the bound session, not the catalog label", () => {
  const { store, session } = fixture();
  const fields = () => statusFields(store, MINIMAL_UI_STATUS_BAR, 120);
  assert.deepEqual(fields().left.map(field => field.text), ["route/current", "最高", "dsh-nsh"]);
  assert.match(fields().left[0].detail, /Catalog display name/);
  session.sessionId = "live";
  session.cwd = "/work/代码/";
  assert.deepEqual(fields().left.map(field => field.text), ["route/old", "低", "代码"]);
  assert.equal(fields().right.length, 0);
  assert.equal(hasContextUsage(session.context), false);
  session.context.totalTokens = 512;
  assert.equal(hasContextUsage(session.context), true);
  assert.equal(fields().right[0].text, "ctx 0.8% (512/64k)");
  assert.equal(hasContextUsage({ ...session.context, maxTokens: 0 }), false);
});

test("interrupt only cancels a running, bound session and requests a fresh projection", () => {
  const { store, session, calls } = fixture();
  stopTurn(store);
  session.running = true;
  stopTurn(store);
  session.sessionId = "live";
  stopTurn(store);
  session.running = false;
  stopTurn(store);
  assert.deepEqual(calls, [["sessions/cancel", { sessionId: "live" }], "refresh"]);
});

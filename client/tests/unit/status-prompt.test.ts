import assert from "node:assert/strict";
import { test } from "bun:test";
import { choiceLabel } from "../../shared/choice-labels.ts";
import { draftOf, nativeEdit, project, replaceSelection, sourceRange } from "../../tui/prompt/editor.ts";
import { cellWidth } from "../../tui/utils/cells.ts";
import { modelTitle, workspacePathLabel, workspaceTitle } from "../../tui/utils/labels.ts";
import { MINIMAL_UI_STATUS_BAR, statusFields } from "../../tui/status/fields.ts";
import { promptDocument, promptEdges, stopTurn } from "../../tui/status/prompt.ts";
import { hasContextUsage } from "../../tui/status/status-metrics.ts";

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
    activeSessionId: () => session.sessionId || null,
    transcript: () => session,
    settings: () => ({
      lang: "zh-CN",
      defaultModel: "magpie/neartoken/deepseek-flash",
      defaultEffort: "max",
      defaultPermission: "workspace-write",
    }),
    currentModel: () =>
      session.sessionId
        ? undefined
        : { label: "DeepSeek V4.1 Flash · NearToken", provider: "magpie", contextWindow: 64000 },
    runtime: () => ({ phase: "ready" }),
    workspaces: () => [{ path: "G:\\Projects\\dsh-nsh" }],
    call: (name, params) => calls.push([name, params]),
    refreshActiveTranscript: () => calls.push("refresh"),
  };
  return { store, session, calls };
}

test("compact footer names the model once and follows the bound session's route", () => {
  const { store, session } = fixture();
  const fields = () => statusFields(store, MINIMAL_UI_STATUS_BAR, 120);
  assert.deepEqual(
    fields().left.map((field) => field.text),
    ["NearToken / DeepSeek V4.1 Flash", "最高", "dsh-nsh"],
  );
  assert.equal(fields().left[0].detail, "点击或 /model 切换模型");
  session.sessionId = "live";
  session.cwd = "/work/代码/";
  assert.deepEqual(
    fields().left.map((field) => field.text),
    ["Route / Old", "低", "代码"],
  );
  assert.equal(fields().right.length, 0);
  assert.equal(hasContextUsage(session.context), false);
  session.context.totalTokens = 512;
  assert.equal(hasContextUsage(session.context), true);
  assert.equal(fields().right[0].text, "ctx 0.8% (512/64k)");
  assert.equal(hasContextUsage({ ...session.context, maxTokens: 0 }), false);
});

test("only the internal default workspace receives a localized title", () => {
  const path = "D:\\Documents\\deepseek-harness\\default-workspace";
  assert.equal(workspaceTitle("default-workspace", "en"), "Default Workspace");
  assert.equal(workspacePathLabel(path, [], "zh-CN", true), "默认工作区");
  assert.equal(
    workspacePathLabel(path, [{ path, name: "UI Project" }], "zh-CN", true),
    "UI Project",
  );
  assert.equal(workspacePathLabel("/src/default-workspace", [], "en", true), "default-workspace");
  assert.equal(workspacePathLabel("/src/custom", [], "zh-CN"), "/src/custom");
});

test("model titles prefer display names and fall back to the last route pair", () => {
  assert.equal(modelTitle("magpie/cloud-api/my_model"), "Cloud Api / My Model");
  assert.equal(modelTitle("basic", { provider: "openai", label: "GPT-4.1" }), "Openai / GPT-4.1");
  assert.equal(modelTitle("local-model"), "Local Model");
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

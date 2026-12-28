import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  agentAnchors, aggregate, compileQuery, descendants, detailPage, projectMatches, seekStep, traceLayout, wave,
} from "../../tui/pages/trajectory-model.ts";
import { agentPreview, duration, indexTrace, ledgerRows, metricRow, preview } from "../../tui/side-panel/trace-model.ts";
import { cellWidth } from "../../tui/utils/cells.ts";

const step = (id, turn, data = {}) => ({ id, turn, kind: "tool", tool: "read", label: "read", status: "done",
  error: null, tokens: 0, durationMs: 100, startedAt: 0, ...data });
const rows = [step("tool-10-reused", 1), step("tool-11-reused", 1, { status: "error", durationMs: 2000, error: "missing" }),
  step("step-20", 2, { kind: "assistant", label: "read", tool: null, durationMs: 1500, tokens: 2048 }),
  step("tool-30-call", 4, { status: "running", durationMs: 0 })];

test("filtered steps keep session wave positions and only target visible members", () => {
  const selected = projectMatches(rows, compileQuery("tool:read err: turn:1 >1s"), 2);
  assert.deepEqual(selected.rows, [rows[1]]);
  assert.deepEqual(selected.columns, [0]);
  assert.deepEqual([...selected.targets], [[0, 0]]);
  assert.deepEqual(projectMatches(rows, compileQuery("kind:assistant tok>2k"), 4).columns, [2]);
  assert.deepEqual(rows.filter(compileQuery("run: <1s")), [rows[3]]);
  assert.deepEqual(rows.filter(compileQuery("报告", new Map([[rows[0].id, { argsPreview: "path=报告" }]]))), [rows[0]]);
  assert.equal(wave(rows, 2, "errors"), "█▁");
  assert.equal(wave(rows, 2, "tokens"), "▁█");
  assert.equal(wave([], 3, "durationMs"), "");
});

test("hotspot keys include kind and the first index is relative to filtered steps", () => {
  const groups = aggregate(rows.slice(1));
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0], { kind: "tool", key: "read", count: 2, errorCount: 1, totalMs: 2000, totalTokens: 0, first: 0 });
  assert.equal(groups[1].first, 1);
  assert.equal(groups[1].totalTokens, 2048);
});

test("turn headings occupy rows but not navigation stops; failures and turn boundaries work in both directions", () => {
  const ledger = ledgerRows(rows);
  assert.equal(ledger.turns, 3);
  assert.equal(ledger.errors, 1);
  assert.equal(ledger.span, undefined);
  // Overlapping calls contribute wall-clock span, not the sum of durations.
  assert.equal(ledgerRows([step("a", 1, { startedAt: 100 }), step("b", 1, { startedAt: 120 })]).span, 120);
  assert.deepEqual(ledger.offsets, [1, 2, 4, 6]);
  assert.ok(ledger.offsets.every((offset, i) => !ledger.lines[offset].header && ledger.lines[offset].index === i));
  assert.equal(seekStep(rows, 0, 1, true), 2);
  assert.equal(seekStep(rows, 3, -1, true), 2);
  assert.equal(seekStep(rows, 2, -1, false), 1);
  assert.equal(seekStep(rows, 0, 1, false), 1);
  assert.equal(seekStep(rows, 1, 1, false), 1);
});

test("viewport reserves inspector and chrome without overrun in short terminals", () => {
  for (const full of [true, false]) for (const expanded of [true, false]) for (const editing of [true, false]) {
    for (const rows of [4, 7, 10, 14, 22, 30, 60]) {
      const g = traceLayout(rows, full, editing, true, true, expanded);
      assert.ok(g.list >= 1 && g.detail >= 0);
      assert.equal(1 + Number(g.header) + Number(g.footer) + Number(editing) + 2 * Number(g.band) + 2 * g.gap + g.list + g.detail, rows);
    }
  }
  assert.equal(traceLayout(30, true, false, true, true, false).detail, 6);
  assert.equal(traceLayout(30, true, false, true, false, true).detail, 0);
  assert.equal(detailPage(15, 6, 0, 1), 5);
  assert.equal(detailPage(15, 6, 5, 1), 9);
  assert.equal(detailPage(15, 6, 9, -1), 4);
  assert.equal(detailPage(15, 20, 9, 0), 0);
});

test("inspector resolves reused call ids by sequence and wraps mixed-width output without ANSI escapes", () => {
  const text = "结果🙂e\u0301".repeat(32);
  const trace = indexTrace({ turns: [], items: [
    { role: "assistant", seq: 20, text: "actual answer", tools: [
      { callSeq: 10, callId: "reused", outputPreview: `\x1b[32m${text}\x1b[0m` },
      { callSeq: 11, callId: "reused", outputPreview: "other output" },
    ] },
  ] });
  const body = preview(rows[0], trace, 20).slice(1);
  assert.ok(body.every(line => cellWidth(line) <= 20));
  assert.equal(body.join(""), text);
  assert.deepEqual(preview(rows[1], trace, 20).slice(1), ["missing", "other output"]);
  assert.ok(preview(rows[2], trace, 20).includes("actual answer"));
  assert.equal(duration(59999), "1m00s");
  for (const width of [14, 26, 47, 90]) {
    const metric = metricRow(true, text, 2, 5, "20ms", width);
    assert.equal(cellWidth(metric.label) + metric.meterColumns + cellWidth(metric.detail), width);
    assert.equal(metric.percent, Math.max(40, 100 / metric.meterColumns));
    assert.equal(metric.detail.trim(), "20ms");
  }
  assert.equal(metricRow(false, text, 0, 0, "0ms", 26).percent, 0);
});

test("agent scopes require actual roster identities and reject ambiguous parent links", () => {
  const agents = [{ id: "A", name: "alpha", parentId: "root" }, { id: "B", name: "beta", parentId: "A" },
    { id: "C", name: "beta", parentId: "root" }, { id: "D", name: "leaf", parentId: "B" }];
  const calls = ["alpha", "beta", "child"].map(id => step(id, 2, { tool: "subagent_fork" }));
  const tools = new Map([["alpha", { metadata: { name: "alpha" } }], ["beta", { metadata: { name: "beta" } }],
    ["child", { resultMeta: { sessionId: "D" } }]]);
  const { byAgent, byStep } = agentAnchors(agents, calls, tools);
  assert.equal(byStep.get("alpha"), "A");
  assert.equal(byStep.has("beta"), false);
  assert.equal(byAgent.get("D"), calls[2]);
  assert.equal(agentAnchors([], calls, tools).byAgent.size, 0);
  assert.deepEqual(descendants(agents, "A").map(row => row.id), ["A", "B", "D"]);
  const summary = agentPreview({ ...agents[0], status: "idle", elapsedMs: null, summary: "verified", tokens: 80 }, 30);
  assert.ok(summary.includes("verified"));
  assert.ok(!summary[0].includes("0ms"));
});

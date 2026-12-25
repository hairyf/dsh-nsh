import { test } from "bun:test";
import assert from "node:assert/strict";
import { working, workLine } from "../../apps/tui/status/working.ts";
import { cellWidth } from "../../apps/tui/utils/cells.ts";

const idle = { running: false, turns: [], items: [], approvals: [], questions: [], queue: [] };
const live = { ...idle, running: true, turns: [{ turn: 2, start: 500 }] };
const reply = { role: "assistant", turn: 2, streaming: true, tools: [], text: "", reasoning: "分析", inputTokens: 10 };
const stage = (state, sending = false, syncing = false) => working(state, sending, syncing, "");
test("host request to reasoning, tool, response and idle; no replay of stale activity", () => {
  assert.equal(stage(idle, true, true).phase, "syncing");
  assert.equal(stage(idle, true).phase, "sending");
  assert.equal(stage({ ...idle, queue: [{ sourceKind: "user", createdAt: 500 }] }).started, 500);
  assert.equal(stage({ ...live, items: [{ ...reply, turn: 1 }] }).phase, "requesting");
  assert.equal(stage({ ...live, items: [reply] }).phase, "thinking");
  assert.equal(stage({ ...live, items: [{ ...reply, reasoning: null, reasoningTokens: 55 }] }).phase, "thinking");
  assert.equal(stage({ ...live, items: [{ ...reply, reasoning: "  ", reasoningTokens: 0 }] }).phase, "requesting");
  assert.equal(stage({ ...live, items: [{ ...reply, tools: [{ name: "read", status: "running" }] }] }).phase, "tool");
  const work = stage({ ...live, workingActivity: "Running read", items: [{ ...reply, text: "abcdefgh" }] });
  assert.equal(work.phase, "responding");
  assert.equal(workLine(work, "zh-CN", 80, 2300, true), "● 回复中… · 总2s · ↑ 10 · ↓ 2 tokens");
  assert.match(workLine(work, "en", 80, 2300, false), /Responding/);
  assert.ok(cellWidth(workLine(work, "zh-CN", 20, 1200, false)) <= 20);
  for (const state of [idle, { ...idle, items: [reply] }, { ...live, questions: [{}] }, { ...live, approvals: [{}] },
    { ...idle, queue: [{ sourceKind: "injected" }, { sourceKind: "user", failed: true }] }]) assert.equal(stage(state), null);
  assert.equal(working(live, false, false, "offline"), null);
});

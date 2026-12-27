import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  assistantText, failureText, foldLines, projectFeed, revealEnd, ROW_CAP, thoughtCountLabel, thoughtExpanded, thoughtPreview, thoughtText, timelineTargets, usage,
} from "../../tui/messages/transcript-model.ts";
import { toolArgs, toolOutput, toolTitle, verdict } from "../../tui/messages/tool-model.ts";

const message = (seq, extra = {}) => Object.freeze({
  id: `msg-${seq}`, seq, turn: 1, role: "assistant", text: "", streaming: false, interrupted: false,
  tools: [], attachments: [], dshUiBlocks: [], dshAppBlocks: [], model: "alpha", inputTokens: 0, outputTokens: 0,
  cacheReadTokens: 0, ...extra,
});
const trace = (turn, startSeq, endSeq, endReason) => Object.freeze({ turn, startSeq, endSeq, endReason });
const call = (callSeq, extra = {}) => Object.freeze({
  callSeq, callId: "reused", status: "done", name: "bash", metadata: { command: "ls" }, argsPreview: "command=ls",
  resultMeta: null, outputPreview: "", ...extra,
});
const state = (items, turns, running = false, steps = []) => ({
  items: Object.freeze(items), turns: Object.freeze(turns), running, trajectory: { steps },
});

test("frozen history: calls preceding a steer keep event order, distinct IDs and failure targets", () => {
  const tools = Object.freeze([call(3, { status: "error" }), call(4, { status: "error" })]);
  const feed = projectFeed(state([
    message(2, { role: "user", text: "first" }), message(7, { tools, reasoning: "plan", text: "done" }),
    message(5, { role: "user", text: "steer" }), message(8),
  ], [trace(1, 1, 9, "completed")]), true);
  assert.deepEqual(feed.rows.map(row => row.seq), [2, 3, 4, 5, 7, 7]);
  assert.deepEqual(feed.rows.map(row => row.kind), ["content", "tool", "tool", "content", "thought", "content"]);
  assert.equal(new Set(feed.rows.map(row => row.id)).size, feed.rows.length);
  assert.equal(feed.failedCall, feed.rows[2].id);
  assert.deepEqual(feed.turns.map(row => row.index), [0, 3]);
  assert.equal(feed.rows.at(-2).phase, "settled");
});

test("background groups require a whole settled run, preserve counts, tools and rail positions", () => {
  const tools = [1, 2, 3].map(i => call(i, { metadata: { run_in_background: true },
    ...(i === 1 ? { resultMeta: { jobId: "j1" } } : { outputPreview: `started background job j${i}` }) }));
  const jobs = ["failed", "completed", "killed"].map((status, i) => ({ id: `j${i+1}`, status }));
  const items = [message(1, { tools }), message(5, { role: "user", text: "next" })];
  const feed = (messages = items, snapshot = jobs, fold = true) => projectFeed({ ...state(messages, []), jobs: snapshot }, false, "en", fold);
  const group = feed().rows[0];
  assert.equal(group.kind, "jobs");
  assert.deepEqual(group.members.map(m => m.tool), tools);
  assert.deepEqual([group.failed, group.killed, feed().turns[0].index], [1, 1, 1]);
  assert.equal(feed(items, jobs, false).turns[0].index, 3);
  assert.equal(feed(items, jobs.slice(0, 2)).rows.length, 4);
  assert.equal(feed(items, [...jobs, { id: "j3", status: "stopping" }]).rows.length, 4);
  for (const divider of [message(1.5, { role: "user", text: "steer" }), message(1.5, { tools: [call(1.5)] })]) {
    assert.equal(feed([...items, divider]).rows.length, 5);
  }
  assert.equal(feed([message(1, { tools: tools.slice(0,2) }), message(3, { turn: 2, tools: tools.slice(2) })]).rows.length, 3);
});

test("usage closes only once per turn after terminal notice; model appears only on change", () => {
  const transcript = state([
    message(2, { inputTokens: 1000, outputTokens: 5, cacheReadTokens: 33 }),
    message(3, { inputTokens: 500, outputTokens: 4, interrupted: true, text: "partial" }),
    message(7, { turn: 2, outputTokens: 8 }), message(11, { turn: 3, inputTokens: 8, model: "beta" }),
    message(15, { turn: 4, inputTokens: 90, streaming: true, text: "working" }),
  ], [{ ...trace(1, 1, 4, "aborted"), durationMs: 62000 }, trace(2, 6, 8, "completed"),
    trace(3, 10, 12, "error"), trace(4, 14, null, null)], true);
  const { rows } = projectFeed(transcript, true);
  assert.deepEqual(rows.map(row => row.kind), ["content", "notice", "summary", "summary", "notice", "summary", "content"]);
  const summaries = rows.filter(row => row.kind === "summary").map(row => row.ledger);
  assert.deepEqual(summaries.map(row => row.outcome), ["interrupted", "completed", "error"]);
  assert.deepEqual(summaries.map(row => row.model), ["alpha", undefined, "beta"]);
  assert.equal(usage(summaries[0], "cache read"), "↑1.5k · ↓9 · cache read 33 · 1m 2s · alpha");
  assert.deepEqual(projectFeed(transcript, false).rows.map(row => row.kind), ["content", "notice", "notice", "content"]);
});

test("orphaned turns without endSeq or usage close before the next prompt", () => {
  const { rows } = projectFeed(state([message(5, { role: "user", turn: 2, text: "go" })],
    [trace(1, 1, null, "interrupted"), trace(2, 4, 7, "completed")]), true);
  assert.deepEqual(rows.map(row => row.kind), ["notice", "content"]);
  assert.equal(rows[0].reason, "interrupted");
  assert.equal(projectFeed(state([message(1, { interrupted: true })], []), false).rows[0].reason, "interrupted");
});

test("expanded history and rail share projected row positions across an oversized tool batch", () => {
  const tools = Array.from({ length: ROW_CAP + 1 }, (_, i) => call(i + 3));
  const feed = projectFeed(state([message(2, { role: "user", text: "first" }), message(150, { tools }),
    message(152, { role: "user", text: "next", turn: 2 })], []), false);
  const first = feed.rows.length - ROW_CAP;
  const targets = timelineTargets(feed.turns, { index: first, offset: 0, remaining: 200 }, first, () => 1);
  assert.equal(targets.up.preview, "first");
  assert.equal(targets.down.preview, "next");
  assert.equal(feed.rows[targets.down.index].id, "msg-152");
});

test("reasoning ticker, in-turn sealing and collapse at turn/end use separate fold states", () => {
  const phases = extra => projectFeed(state([message(9, { streaming: true, reasoning: "step", ...extra })],
    [trace(1, 1, null, null)], true), false).rows.find(row => row.kind === "thought").phase;
  assert.equal(phases({ tools: [call(2)] }), "live");
  assert.equal(phases({ text: "answer" }), "sealed");
  assert.equal(phases({ tools: [call(3, { status: "running" })] }), "sealed");
  assert.equal(thoughtExpanded("live", true, true, false), true);
  assert.equal(thoughtExpanded("sealed", false, false, false), true);
  assert.equal(thoughtExpanded("settled", false, false, false), false);
  assert.equal(thoughtExpanded("settled", true, false, true), true);
  assert.deepEqual(thoughtPreview("brief"), ["brief", " ", " "]);
  assert.deepEqual(thoughtPreview("one\ntwo\nthree\nfour"), ["…two", "three", "four"]);
});

test("reported reasoning count renders one live or settled header, never replaces real text", () => {
  const row = message(3, { streaming: true, reasoningTokens: 1234 });
  const shape = projectFeed(state([row], [trace(1, 1, null, null)], true), false);
  assert.deepEqual(shape.rows.map(row => row.kind), ["thought"]);
  assert.equal(shape.rows[0].phase, "live");
  assert.equal(thoughtCountLabel(row, true, "en"), "Thinking · ~1.2k tokens");
  assert.equal(thoughtCountLabel(row, true, "zh-CN"), "思考中 · ~1.2k tokens");
  const settled = projectFeed(state([{ ...row, streaming: false }], [trace(1, 1, 5, "completed")]), false);
  assert.deepEqual(settled.rows.map(row => row.phase), ["settled"]);
  assert.equal(thoughtCountLabel(row, false, "en"), "Thought · ~1.2k tokens");
  assert.equal(thoughtCountLabel(row, false, "zh-CN"), "已思考 · ~1.2k tokens");
  assert.equal(thoughtCountLabel({ ...row, reasoningTokens: 0 }, false, "en"), "");
  const prose = { ...row, reasoning: "real", reasoningTranslated: "原文" };
  assert.equal(thoughtCountLabel(prose, false, "en"), "");
  assert.equal(thoughtText(prose, true), "原文");
  assert.equal(thoughtText(prose, false), "real");
  assert.equal(thoughtCountLabel(message(4), true, "en"), "");
});

test("reasoning requires actual text or a positive count, not waiting, blank blocks or ordinary output", () => {
  const reply = { text: "hello~", outputTokens: 120 };
  const { rows } = projectFeed(state([
    message(1, { role: "user", text: "hello~", reasoning: "not assistant" }),
    message(2, { ...reply, reasoningTokens: 0, reasoning: "\n \t", reasoningTranslated: "\x1b[0m" }),
    message(3, { ...reply, reasoning: "  ", reasoningTokens: 93 }),
    message(4, { streaming: true }),
  ], [], true), false);
  assert.deepEqual(rows.map(row => row.kind), ["content", "content", "thought", "content", "content"]);
  assert.equal(thoughtCountLabel(rows[2].item, false, "en"), "Thought · ~93 tokens");
  assert.equal(thoughtText({ reasoning: "real", reasoningTranslated: "\n" }, true), "real");
});

test("reasoning keeps the same row identity before, alongside and after a streamed reply", () => {
  for (const [phase, text, running] of [["live", "", true], ["sealed", "partial", true], ["settled", "final", false]]) {
    const row = message(3, { text, reasoning: "sample", streaming: running });
    const { rows } = projectFeed(state([row], [trace(1, 1, running ? null : 4, running ? null : "completed")], running), false);
    assert.deepEqual(rows.map(r => r.id), text ? ["thought:msg-3", "msg-3"] : ["thought:msg-3"]);
    assert.equal(rows[0].phase, phase);
    assert.equal(thoughtText(rows[0].item, false), "sample");
  }
});

test("one durable question record after settlement, ordered custom choices and no raw secret data", () => {
  const ask = call(3, { name: "ask_user_question", metadata: { questions: [
    { question: "Which database?" }, { question: "Anything else?" }, { question: "Private", secret: true }, null,
  ] }, outputPreview: JSON.stringify({ answers: [
    { selected: ["SQLite", "Postgres"] }, { selected: [], custom: "keep it local" },
    { selected: ["sensitive"], custom: "also-sensitive" }, { selected: ["invalid"] },
  ] }) });
  const project = extra => projectFeed(state([message(6, { tools: [{ ...ask, ...extra }] })], []), false).rows;
  assert.deepEqual(project({ status: "running" }), []);
  const rows = project({});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, "question");
  assert.deepEqual(rows[0].lines, ["· Which database? → SQLite、Postgres", "· Anything else? → keep it local", "· Private → ••••"]);
  assert.doesNotMatch(JSON.stringify(rows), /sensitive|invalid/);
  assert.deepEqual(project({ outputPreview: "not JSON" })[0].lines, []);
  assert.deepEqual(project({ metadata: null })[0].lines, []);
  const error = project({ status: "error", outputPreview: "ASK_ABORTED" })[0];
  assert.equal(error.error, "ASK_ABORTED");
  assert.deepEqual(error.lines, []);
});

test("ask results sort after intervening prompts; failed asks disclose only actual failure facts", () => {
  for (const failureCode of ["ASK_ABORTED", "ASK_CANCELLED"]) {
    const ask = call(3, { name: "ask_user_question", status: "error", resultSeq: 6, metadata: { questions: [{ question: "hidden" }] },
      failureCode, failureName: "UserQuestionError", outputPreview: "the user cancelled ask_user_question" });
    const rows = projectFeed(state([message(3, { tools: [ask] }), message(4, { role: "user", text: "steer" })], []), false, "en").rows;
    assert.deepEqual(rows.map(row => row.seq), [4, 6]);
    assert.equal(rows[1].error, `UserQuestionError: ${failureCode} — the user cancelled ask_user_question`);
    assert.doesNotMatch(JSON.stringify(rows[1]), /hidden|→/);
  }
  assert.equal(failureText(call(2, { failureCode: "ASK_ABORTED", outputPreview: "ASK_ABORTED" }), "en"), "ASK_ABORTED");
  assert.equal(failureText(call(2, { failureCode: "AUTO_REVIEW_DENIED", failureReason: "权限不足", outputPreview: "denied" }), "zh-CN"),
    "自动授权审查拒绝，未执行 — 权限不足");
});

test("a reused live item keeps its new reply after all tool calls and the answered ask", () => {
  const tools = [call(2, { name: "ask_user_question", resultSeq: 6 }), call(3, { resultSeq: 5 })];
  const items = [message(2, { tools, text: "reply", reasoning: "plan", streaming: true }), message(4, { role: "user", text: "steer" })];
  const feed = projectFeed(state(items, [trace(1, 1, null, null)], true), false);
  assert.deepEqual(feed.rows.map(row => row.kind), ["tool", "content", "question", "thought", "content"]);
  assert.equal(feed.rows.at(-1).item.text, "reply");
  assert.equal(feed.rows.at(-1).item.seq, 2);
});

test("running timers bind to the exact call sequence and stop on turn close", () => {
  const item = message(11, { tools: [call(8, { status: "running" })] });
  const steps = [8, 10].map(seq => ({ kind: "tool", status: "running", id: `tool-${seq}-reused`, startedAt: seq * 10 }));
  const live = projectFeed(state([item], [trace(1, 1, null, null)], true, steps), false).rows[0];
  assert.equal(live.startedAt, 80);
  assert.equal(live.closed, false);
  const closed = projectFeed(state([item], [trace(1, 1, 12, "aborted")], false, steps), false).rows[0];
  assert.equal(closed.id, live.id);
  assert.equal(closed.closed, true);
  assert.equal(closed.startedAt, undefined);
});

test("output tails scrub OSC and ANSI, rewrite progress, fit wide glyphs and preserve blank lines", () => {
  const raw = "\n1\n2\n3\n4\n\n5\n6\nold\r\x1b[31mnew\x1b[0m\r\n\x1b]8;;url\x07中文你好\x1b]8;;\x07\n";
  assert.deepEqual(toolOutput(raw, true, false, 5), { lines: ["2", "3", "4", "", "5", "6", "new", "中文…"], omitted: 2, total: 10 });
  assert.deepEqual(toolOutput("\tOK\n", true, true, 20).lines, ["    OK"]);
  assert.deepEqual(toolOutput("", true, false, 20).lines, []);
  assert.equal(toolOutput("a\n".repeat(402), true, true, 10).omitted, 202);
});

test("settled output shows the fourth line in place of a hint, larger histories stay bounded", () => {
  assert.equal(toolOutput("a\n".repeat(4), false, false, 10).lines.length, 4);
  assert.equal(toolOutput("a\n".repeat(5), false, false, 10).omitted, 2);
  const many = toolOutput("a\n".repeat(405), false, true, 10);
  assert.equal(many.lines.length, 400);
  assert.equal(many.omitted, 5);
});

test("metadata keeps whole script and out-of-band exit facts even with folded output", () => {
  const tool = call(3, { metadata: { command: "echo first\necho second\n", cwd: "project" }, resultMeta: { exitCode: 9, signal: "SIGKILL" } });
  assert.deepEqual(toolTitle(tool, true, false, String), { detail: "echo first", hidden: 1 });
  assert.equal(toolTitle(tool, false, false, String).detail, tool.metadata.command);
  assert.equal(toolTitle(tool, true, true, String).detail, tool.metadata.command);
  assert.deepEqual(JSON.parse(toolArgs(tool)), { cwd: "project" });
  assert.deepEqual(verdict(tool), { exit: 9, signal: "SIGKILL" });
  assert.equal(verdict({ ...tool, status: "running" }), undefined);
  assert.equal(verdict({ ...tool, resultMeta: { exitCode: 0 } }).exit, undefined);
});

test("display strips exactly one narration, keeps a sole settled line, and never cuts an emoji in half", () => {
  assert.equal(assistantText(message(1, { text: "⏵ running\n\n⏵ answer" })), "⏵ answer");
  assert.equal(assistantText(message(1, { text: "⏵ running", streaming: true })), "");
  assert.equal(assistantText(message(1, { text: "⏵ running" })), "⏵ running");
  const prefix = "x".repeat(999);
  assert.equal(foldLines(`${prefix}🤔\nnext`, String), `${prefix} 2\nnext`);
  const linked = `${prefix.slice(0, 985)} [guide](https://example.org/docs)`;
  assert.equal(foldLines(linked, String, true), linked);
  assert.notEqual(foldLines(linked, String), linked);
  const prose = `[guide](https://example.org) ${prefix}`;
  assert.equal(foldLines(prose, String, true), foldLines(prose, String));
  assert.equal(revealEnd("ab🤔cd", 0), 4);
  assert.equal(revealEnd("x".repeat(80), 0), 10);
});

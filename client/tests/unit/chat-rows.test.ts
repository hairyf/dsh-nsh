import assert from "node:assert/strict";
import { test } from "bun:test";
import { diffCounts } from "../../shared/diff-counts.ts";
import {
  composerQueue,
  createChatRowsCache,
  deriveRows,
  workPolicy,
  workTitle,
} from "../../app/features/chat/chat-rows.ts";

// ui-chat grouping and disclosure rules with the bridge's nested tool calls,
// older dsh-go snapshots and complete snapshot replacement.
const state = (items, rest = {}) => ({
  sessionId: "session",
  items,
  running: false,
  approvals: [],
  questions: [],
  queue: [],
  artifacts: [],
  ...rest,
});
const message = (seq, text, rest = {}) => ({ id: `msg-${seq}`, seq, role: "assistant", turn: 1, text, streaming: false,
  reasoning: null, reasoningTranslated: null, tools: [], attachments: [], dshUiBlocks: [], dshAppBlocks: [], ...rest });
const user = (seq, rest) => message(seq, "question", { role: "user", ...rest });
const tool = (callId, name = "bash", rest = {}) => ({ callId, name, status: "done", diff: [], metadata: null, ...rest });
const calls = (seq, ...tools) => message(seq, "", { tools });
const trace = (startSeq, endSeq, endReason = "completed") => ({ startSeq, endSeq, endReason });
const kinds = rows => rows.map(r => r.kind);
const keys = rows => rows.map(r => r.key);
const ids = calls => calls.map(c => c.tool.callId);
const verbose = { transcriptView: "verbose" };
const detailed = { transcriptView: "detailed" };
const next = { collapseTiming: "next-input" };
const final = { foldedReplies: "final" };
const pending = requestId => ({ sourceKind: "user", requestId });

test("every run groups by default; only a trailing run stays live before a queued prompt", () => {
  const items = [user(1), calls(2, tool("a"), tool("b")), message(3, "working"), calls(4, tool("c")), calls(5, tool("d"), tool("e"))];
  const rows = deriveRows(state(items, { running: true, queue: [pending("next")] }));
  assert.deepEqual(kinds(rows), ["user", "process", "assistant", "process", "pending"]);
  assert.equal(rows[1].live, false);
  assert.deepEqual(ids(rows[3].rows.map(r => r.call)), ["c", "d", "e"]);
  assert.equal(rows[3].live, true);
  assert.equal(deriveRows(state([...items, message(6, "", { reasoning: "think" })], { running: true }))[3].live, true);
  assert.equal(deriveRows(state([...items, message(6, "reply")], { running: true }))[3].live, false);
});

test("positive reasoning usage survives a count-only record, without duplicating it on a split reply", () => {
  const project = item => deriveRows(state([item], { turns: [] }));
  for (const reasoningTokens of [null, 0]) assert.deepEqual(project(message(1, "", { reasoningTokens })), []);
  assert.equal(project(message(1, "", { reasoningTokens: 93 }))[0].item.reasoningTokens, 93);
  const [step, reply] = project(message(1, "done", { reasoning: "note", reasoningTokens: 93 }));
  assert.equal(step.rows[0].item.reasoningTokens, 93);
  assert.equal(reply.item.reasoningTokens, null);
});

test("a peer lookup alone is ordinary; separated conversations remember earlier exchanges", () => {
  const rows = deriveRows(state([calls(1, tool("look", "peers")), message(2, "checking"),
    calls(3, tool("ask", "peers_send"), tool("work", "peers_work"), tool("wait", "peers_wait"))], { running: true }));
  assert.deepEqual(kinds(rows), ["process", "assistant", "peer", "process", "peer"]);
  assert.equal(rows[2].live, false);
  assert.deepEqual(ids(rows[4].earlier), ["look", "ask"]);
  assert.equal(rows[4].live, true);
});

test("pending approvals attach once; automatic and engine notices disappear; orphans precede questions and prompts", () => {
  const request = { eventId: "attached", callId: "p" };
  const rows = deriveRows(state([calls(1, tool("p", "peers_send", { status: "running" }))], {
    running: true, approvals: [request, request, { eventId: "orphan" }, { eventId: "auto" }], autoAnswered: ["auto"],
    questions: [{ eventId: "q" }, { eventId: "q" }], queue: [{ requestId: "engine", sourceKind: "goal" }, { requestId: "missing" },
      { requestId: "unknown", sourceKind: "unknown" }, { requestId: "future", sourceKind: "new-plugin" }, pending("human")],
  }));
  assert.deepEqual(kinds(rows), ["tool", "approval", "question", "pending"]);
  assert.deepEqual(rows[0].call.approvals, [request]);
  assert.deepEqual(keys(rows).slice(1), ["aporphan", "qq", "phuman"]);
});

test("the echoed prompt keeps its key even if the queue lags; no blank typing row", () => {
  const opts = { running: true, queue: [pending("id")] };
  const before = deriveRows(state([], opts));
  const after = deriveRows(state([user(1, { requestId: "id" }), message(2, "", { streaming: true })], opts));
  assert.deepEqual(kinds(after), ["user"]);
  assert.deepEqual(keys(before), keys(after));
  assert.equal(after[0].stable, true);
  assert.deepEqual(kinds(deriveRows(state([user(1)]))), ["user"]);
});

test("only queued turns live in the composer, steering moves to the transcript until echoed", () => {
  const prompt = { ...pending("next"), mode: "queue", inboxId: "item" };
  const steering = { ...pending("step"), mode: "steer", slot: "next-step" };
  const options = { running: true, queue: [steering, prompt, prompt, { sourceKind: "goal" }] };
  const chat = state([user(1)], options);
  assert.deepEqual(composerQueue(chat), [prompt]);
  assert.deepEqual(kinds(deriveRows(chat)), ["user", "pending"]);
  const moved = state([], { queue: [{ ...prompt, slot: "next-step" }] });
  assert.deepEqual(composerQueue(moved), []);
  assert.deepEqual(kinds(deriveRows(moved)), ["pending"]);
  const echoed = state([user(2, { requestId: "step" })], options);
  assert.deepEqual(composerQueue(echoed), [prompt]);
  assert.deepEqual(kinds(deriveRows(echoed)), ["user"]);
});

test("distinct dispatches can reuse an id; only the unambiguous unresolved call owns approval", () => {
  const a = tool("same", "bash", { callSeq: 2 });
  const b = tool("same", "bash", { callSeq: 4, status: "running" });
  const approvals = [{ eventId: "id", callId: "same" }];
  const rows = deriveRows(state([calls(1, a, b)], { running: true, approvals }), detailed);
  assert.deepEqual(keys(rows), ["tool-call:2:same", "tool-call:4:same"]);
  assert.deepEqual(rows[0].call.approvals, []);
  assert.deepEqual(rows[1].call.approvals, approvals);
  const ambiguous = deriveRows(state([calls(1, { ...a, status: "running" }, b)], { running: true, approvals }), detailed);
  assert.deepEqual(kinds(ambiguous), ["tool", "tool", "approval"]);
});

test("interleaved input keeps a whole turn open, separates step runs and preserves the footnote", () => {
  const turns = [trace(0, 10)];
  const items = [user(1), calls(2, tool("a")), message(3, "checking", { reasoning: "plan" }), user(4),
    calls(5, tool("b")), user(6), calls(7, tool("c")), message(8, "answer", { reasoning: "why", reasoningTranslated: "译" })];
  const original = structuredClone(items);
  const rows = deriveRows(state(items, { turns }));
  assert.deepEqual(keys(rows), ["u1", "tp0", "sp:ta", "msg-3", "u4", "sp:tb", "u6", "sp:tc", "msg-8"]);
  assert.equal(rows[1].collapsible, false);
  assert.equal(rows[3].showActions, true);
  assert.equal(rows[3].footnote, undefined);
  assert.equal(rows[8].footnote, turns[0]);
  assert.equal(rows[8].item.reasoningTranslated, null);
  assert.equal(rows[7].rows.at(-1).item.reasoningTranslated, "译");
  assert.deepEqual(items, original);
});

test("running turns stay open, copy only before a steer; finished earlier turns close even without a new user", () => {
  const items = [calls(1, tool("first")), message(2, "done"), calls(4, tool("second")), message(5, "progress"), user(6), message(7, "stream")];
  const rows = deriveRows(state(items, { turns: [trace(0, 3), trace(4, null, null)], running: true }));
  assert.deepEqual(kinds(rows), ["process", "assistant", "process", "assistant", "user", "assistant"]);
  assert.equal(rows[0].scope, "turn");
  assert.equal(rows[2].scope, "step");
  assert.deepEqual(rows.filter(r => r.kind === "assistant").map(r => r.showActions), [true, true, false]);
  assert.equal(rows[5].footnote, undefined);
});

test("stopped/error turns stay open; the aborted notice after interrupted text is not repeated", () => {
  for (const reason of ["aborted", "error"]) {
    const items = [calls(1, tool("a")), message(2, "partial", { interrupted: true }),
      message(3, reason, { role: "system", noticeKind: reason })];
    const rows = deriveRows(state(items, { turns: [trace(0, 3, reason)] }));
    assert.deepEqual(kinds(rows), reason === "aborted" ? ["process", "process", "assistant"] : ["process", "process", "assistant", "notice"]);
    assert.equal(rows[0].collapsible, false);
    assert.equal(rows[2].showActions, true);
    assert.equal(workTitle(rows[0], true), reason === "aborted" ? "已停止" : "处理失败");
  }
});

test("a tool after progress invalidates the positional fallback; a tool-only end gets its own footnote", () => {
  const rows = deriveRows(state([user(1), message(2, "progress", { tools: [tool("a")] })]));
  assert.deepEqual(kinds(rows), ["user", "process", "footnote"]);
  assert.equal(rows[1].messages, 1);
  assert.equal(rows[1].toolCalls, 1);
  assert.deepEqual(kinds(rows[1].rows), ["assistant", "process"]);
  assert.deepEqual(kinds(rows[1].collapsedRows), ["assistant"]);
  assert.deepEqual(kinds(deriveRows(state([calls(1, tool("a"))]))), ["process", "footnote"]);
});

test("two explicit answers survive late work; inline reasoning is work even without tools", () => {
  const rows = deriveRows(state([message(1, "working"), message(2, "A", { isFinalAnswer: true, reasoning: "plan" }),
    message(3, "B", { isFinalAnswer: true }), message(4, "late"), calls(5, tool("tail"))]), final);
  assert.deepEqual(keys(rows[0].collapsedRows), ["msg-2", "msg-3"]);
  assert.equal(rows[0].messages, 2);
  assert.equal(rows[0].rows[1].rows[0].key, "msg-2#r");
  assert.equal(rows[0].collapsedRows[0].showActions, false);
  assert.equal(rows[0].collapsedRows[1].showActions, true);
  assert.deepEqual(kinds(deriveRows(state([message(1, "A", { reasoning: "plan" })]))), ["process", "assistant"]);
});

test("native receipts split runs and remain visible exactly once outside the folded tool", () => {
  const receipt = tool("q", "ask_user_question", { metadata: { questions: [{ id: "id", question: "Choose" }] },
    outputPreview: JSON.stringify({ answers: [{ id: "id", selected: ["A"], custom: "more" }] }) });
  const items = [calls(1, tool("a"), tool("b"), receipt, tool("c"), tool("d"), tool("e")), message(2, "answer")];
  const rows = deriveRows(state(items));
  assert.deepEqual(kinds(rows), ["process", "assistant"]);
  assert.deepEqual(kinds(rows[0].rows), ["process", "tool", "process"]);
  assert.equal(rows[0].rows[0].rows[2].placement, "rowOnly");
  assert.equal(rows[0].collapsedRows[0].placement, "cardOnly");
  assert.equal(rows[0].collapsedRows[0].call.card.replies[0].answer, "A\nmore");
  receipt.outputPreview = "{bad";
  assert.deepEqual(kinds(deriveRows(state(items))[0].rows), ["process"]);
});

test("diff summaries hide zero totals and preserve one-sided changes and terminal spacing", () => {
  assert.equal(diffCounts(0, 0), "");
  assert.equal(diffCounts(0, 0, " "), "");
  assert.equal(diffCounts(4, 0), "+4  −0");
  assert.equal(diffCounts(0, 3), "+0  −3");
  assert.equal(diffCounts(2, 1, " "), "+2 −1");
});

test("changes cover a whole steered turn, accumulate per file in first-edit order and precede artifacts", () => {
  const edit = (id, path, status = "done") => tool(id, "apply_patch", { status, diff: [{ path, additions: 2, deletions: 1, lines: [] }] });
  const rows = deriveRows(state([calls(1, edit("a", "one")), user(2), calls(3, edit("b", "two"), edit("c", "one"), edit("bad", "bad", "error")),
    message(4, "done"), message(7, "next")], { turns: [trace(0, 5), trace(6, 8)], artifacts: [{ id: "file", endSeq: 5 }] }));
  assert.deepEqual(keys(rows), ["tp0", "sp:ta", "u2", "sp:tb", "msg-4", "chga", "art5", "tp6", "msg-7"]);
  assert.deepEqual(rows[5].files.map(f => [f.path, f.additions]), [["one", 4], ["two", 2]]);
});

test("commands use strict sequence boundaries; local notices follow the transcript", () => {
  const commands = [{ key: "c2", seq: 2, done: true }, { key: "local", seq: null, done: false }];
  const rows = deriveRows(state([user(1), message(2, "A"), user(4), message(5, "B")], { commands, turns: [] }));
  assert.deepEqual(keys(rows), ["u1", "msg-2", "c2", "u4", "msg-5", "local"]);
  assert.equal(rows[2].stable, true);
  assert.equal(rows.at(-1).stable, false);
});

test("legacy live holders put buffered tools before the committed response; latest errors are not folded", () => {
  const items = [user(1), message(3, "answer", { id: "live-2", tools: [tool("a")] })];
  assert.deepEqual(kinds(deriveRows(state(items))), ["user", "process", "assistant"]);
  assert.deepEqual(kinds(deriveRows(state(items, { turnError: "failure" }))), ["user", "process", "process", "assistant"]);
});

test("result media splits runs even while generating; tool arguments alone cannot produce a card", () => {
  const media = { "dsh-go/media": { kind: "video", status: "running" } };
  const items = [calls(1, tool("input", "generate", { metadata: media }), tool("result", "generate", { resultMeta: media, status: "running" }), tool("last"))];
  const rows = deriveRows(state(items, { running: true }));
  assert.deepEqual(kinds(rows), ["process", "tool", "process"]);
  assert.equal(rows[0].rows[0].call.card, undefined);
  assert.equal(rows[1].call.card.status, "running");
});

test("reused provider IDs do not collide across turn change cards", () => {
  const edit = () => tool("x", "apply_patch", { diff: [{ path: "a", additions: 1, deletions: 0, lines: [] }] });
  const rows = deriveRows(state([calls(1, edit()), message(2, "A"), message(3, "", { tools: [edit()], turn: 2 }), message(4, "B", { turn: 2 })]));
  assert.equal(rows.filter(r => r.kind === "changes").length, 2);
  assert.equal(new Set(keys(rows)).size, rows.length);
});

test("a draft-only delta preserves immutable history; edits, cards and commits invalidate it", () => {
  const project = createChatRowsCache();
  const initial = state([user(1), message(2, "An", { streaming: true })], { running: true });
  const first = project(initial);
  const next = structuredClone(initial);
  next.items[1].text = "Answer";
  const second = project(next);
  assert.equal(first[0], second[0]);
  assert.notEqual(first[1], second[1]);
  assert.equal(first[1].item.text, "An");
  assert.equal(project(structuredClone(next)), second);
  const edit = structuredClone(next);
  edit.items[0].text = "edited";
  assert.equal(project(edit)[0].item.text, "edited");
  assert.equal(project({ ...edit, questions: [{ eventId: "q" }] }).at(-1).kind, "question");
  const done = structuredClone(edit);
  done.running = done.items[1].streaming = false;
  assert.equal(project(done).at(-1).showActions, true);
});

test("all sixteen policies have stable identity, with detailed aliases and desktop defaults", () => {
  const policies = new Set();
  for (const [transcriptView, traits] of Object.entries({
    compact: [true, "collapsed", false, false, false], standard: [true, "collapsed", true, true, false],
    detailed: [true, "history", true, true, false], verbose: [false, "none", false, true, true],
  })) for (const collapseTiming of ["completion", "next-input"]) for (const foldedReplies of ["all", "final"]) {
    const prefs = { transcriptView, collapseTiming, foldedReplies };
    const p = workPolicy(prefs);
    assert.equal(workPolicy({ ...prefs }), p);
    assert.deepEqual([p.mode, p.collapseTiming, p.foldedReplies], Object.values(prefs));
    assert.deepEqual([p.foldCompletedTurns, p.stepGrouping, p.liveProcessDetail, p.settledReasoningPreview, p.programCallsOpen], traits);
    policies.add(p);
  }
  assert.equal(policies.size, 16);
  assert.equal(workPolicy(), workPolicy({ transcriptView: "standard", collapseTiming: "completion", foldedReplies: "all" }));
  for (const alias of ["expanded", "normal"]) assert.equal(workPolicy({ transcriptView: alias }), workPolicy(detailed));
});

test("singletons group; standard and compact differ only in live details, detailed and verbose keep current work flat", () => {
  const snapshot = state([calls(1, tool("r", "read", { status: "running", metadata: { file_path: "docs/index.ts" } }))], { running: true });
  const [standard] = deriveRows(snapshot);
  assert.equal(standard.scope, "step");
  assert.equal(standard.defaultOpen, false);
  assert.equal(workTitle(standard, true), "正在读取文件 · docs/index.ts");
  assert.equal(workTitle(deriveRows(snapshot, { transcriptView: "compact" })[0], true), "正在读取文件");
  for (const prefs of [detailed, verbose]) assert.deepEqual(kinds(deriveRows(snapshot, prefs)), ["tool"]);
  const closed = state([calls(1, tool("r", "read")), message(2, "done")]);
  const [historical] = deriveRows(closed, detailed);
  assert.equal(historical.defaultOpen, false);
  assert.equal(historical.rows[0].scope, "step");
  const flat = deriveRows(closed, verbose);
  assert.equal(flat[0].collapsible, false);
  assert.deepEqual(kinds(flat), ["process", "tool", "assistant"]);
});

test("next-input defers an exchange across background turns until a true local send or new input", () => {
  const turns = [trace(0, 4), trace(5, 8)];
  const items = [user(1), calls(2, tool("a")), message(3, "A"), calls(6, tool("b")), message(7, "B")];
  const prefs = { ...next, ...detailed };
  const headers = (state, options = prefs) => deriveRows(state, options).filter(r => r.scope === "turn");
  const current = headers(state(items, { turns }));
  assert.deepEqual(current.map(r => r.defaultOpen), [true, true]);
  assert.deepEqual(current.map(r => r.rows[0].kind), ["tool", "tool"]);
  const standard = headers(state(items, { turns }), next);
  assert.deepEqual(standard.map(r => r.rows[0].scope), ["step", "step"]);
  for (const queue of [[{ sourceKind: "goal" }], [{ ...pending("queued"), inboxId: "i" }], [{ ...pending("failed"), failed: true }]]) {
    assert.deepEqual(headers(state(items, { turns, queue })).map(r => r.defaultOpen), [true, true]);
  }
  assert.deepEqual(headers(state(items, { turns, queue: [pending("new")] })).map(r => r.defaultOpen), [false, false]);
  const later = headers(state([...items, user(10), calls(11, tool("c")), message(12, "C")], { turns: [...turns, trace(9, 13)] }));
  assert.deepEqual(later.map(r => r.defaultOpen), [false, false, true]);
  assert.deepEqual(later.map(r => r.rows[0].kind), ["process", "process", "tool"]);
});

test("opening prompts do not force a turn open; only replies remain visible when folded", () => {
  const snapshot = state([user(1), user(2), message(3, "progress", { reasoning: "private step" }), calls(4, tool("a")),
    message(5, "done", { isFinalAnswer: true, reasoning: "final step" })]);
  for (const prefs of [{}, { ...detailed, ...next }]) {
    const rows = deriveRows(snapshot, prefs);
    assert.deepEqual(kinds(rows), ["user", "user", "process", "assistant"]);
    assert.equal(rows[2].collapsible, true);
    assert.deepEqual(keys(rows[2].collapsedRows), ["msg-3"]);
    assert.equal(rows[2].collapsedRows[0].item.reasoning, null);
    assert.equal(rows.at(-1).item.reasoning, null);
    assert.deepEqual(deriveRows(snapshot, { ...prefs, ...final })[2].collapsedRows, []);
  }
  const replies = state([message(1, "progress"), message(2, "done")]);
  assert.equal(deriveRows(replies)[0].collapsible, false);
  assert.equal(deriveRows(replies, final)[0].collapsible, true);
});

test("localized completed titles rank distinct calls by frequency, then first appearance, without counts", () => {
  const group = (...names) => deriveRows(state([calls(1, ...names.map((name, i) => tool(String(i), name))), message(2, "done")]))[0].rows[0];
  const joined = group("read", "grep");
  assert.equal(workTitle(joined, true), "已读取文件并搜索代码");
  assert.equal(workTitle(joined, false), "Read files and searched code");
  assert.equal(workTitle(group("edit", "read"), true), "修改了文件并已读取文件");
  assert.equal(workTitle(group("subagent_fork"), true), "已协调子智能体");
  const many = group("web_search", "read", "grep", "subagent", "subagent_fork", "cordis_inspect");
  assert.equal(many.subagents, 2);
  assert.equal(many.toolCalls, 4);
  assert.equal(many.activity, "search");
  assert.equal(workTitle(many, true), "已搜索代码，已协调子智能体，已搜索网页等");
  assert.equal(workTitle(many, false), "Searched code, coordinated subagents, searched the web, etc.");
  const thought = deriveRows(state([message(1, "answer", { reasoning: "plan" })]))[0].rows[0];
  assert.equal(workTitle(thought, true), "已完成分析");
  assert.equal(workTitle(thought, false), "Analysis completed");
});

test("live titles use the newest dispatch, bounded argument text, and the latest nonempty reasoning paragraph", () => {
  const live = (...items) => deriveRows(state(items, { running: true }))[0];
  const active = (name, metadata, callSeq) => tool(name, name, { status: "running", metadata, callSeq });
  const row = live(calls(1, active("bash", { command: "ls", description: " List  files\nnow " }, 3), active("read", {}, 2)));
  assert.equal(workTitle(row, false), "Running commands · List files now");
  const question = live(calls(1, active("ask_user_question", { questions: [{ question: "" }, { question: "Which?" }] })));
  assert.equal(workTitle(question, true), "等待你的操作 · Which?");
  assert.equal(workTitle(live(calls(1, active("web_search", { queries: ["a", "b"] }))), false), "Searching the web · a, b");
  const emoji = "👩🏽‍💻";
  for (const length of [160, 161]) {
    const long = live(calls(1, active("write", { file_path: emoji.repeat(length) })));
    assert.equal(long.detail, length === 160 ? emoji.repeat(160) : `${emoji.repeat(159)}…`);
  }
  const reasoning = message(2, "", { reasoning: "<signature>opaque</signature>\nfirst\n\n  **Next**\n  step\n\n", streaming: true });
  assert.equal(workTitle(live(reasoning), true), "正在分析请求 · Next step");
  assert.equal(workTitle(live(calls(1, tool("a", "read")), reasoning), true), "已读取文件，正在思考下一步 · Next step");
  assert.equal(workTitle(live(calls(1, tool("a", "read"))), false), "Read files, thinking about the next step");
  assert.deepEqual(deriveRows(state([message(2, "", { reasoning: "<signature>opaque", streaming: true })], { running: true })), []);
});

test("turn title is duration or status and ungrouped failure never loses its reply", () => {
  const header = (durationMs, endReason = "completed", endSeq = 3) => deriveRows(state([message(1, "answer")], {
    turns: [{ ...trace(0, endSeq, endReason), durationMs }],
  }))[0];
  assert.equal(workTitle(header(), true), "已完成");
  assert.equal(workTitle(header(0), true), "已完成，用时 1 秒");
  assert.equal(workTitle(header(7000), true), "已完成，用时 7 秒");
  assert.equal(workTitle(header(61234), true), "已完成，用时 1 分 1 秒");
  assert.equal(workTitle(header(3600999), true), "已完成，用时 1 小时 0 分 0 秒");
  assert.equal(workTitle(header(61234), false), "Completed in 1m 1s");
  assert.equal(workTitle(header(61234, "interrupted", null), false), "Stopped");
  assert.equal(workTitle(header(61234, "error"), false), "Failed");
});

test("secret responses are masked on the card, raw tool and failure fallback without mutating snapshots", () => {
  const secret = "do-not-display";
  const metadata = { questions: [{ id: "id", question: "Password", secret: true }, { id: "color", question: "Color" }] };
  const output = JSON.stringify({ answers: [{ id: "id", selected: [secret], custom: secret }, { id: "color", selected: ["blue"] }] });
  for (const outputPreview of [output, `truncated:${secret}`]) {
    const ask = tool("q", "ask_user_question", { metadata, outputPreview, summary: secret, failureReason: secret, resultMeta: { value: secret } });
    const snapshot = state([message(1, "check", { tools: [ask] }), message(2, "done")]);
    const original = structuredClone(snapshot);
    for (const prefs of [verbose, {}, final]) assert.equal(JSON.stringify(deriveRows(snapshot, prefs)).includes(secret), false);
    if (outputPreview === output) {
      const card = deriveRows(snapshot)[0].collapsedRows.at(-1).call.card;
      assert.deepEqual(card.replies.map(r => r.answer), ["••••••", "blue"]);
    }
    assert.deepEqual(snapshot, original);
  }
});

test("streamed reasoning, tools and Markdown replay only the open turn across grouping modes", () => {
  for (const prefs of [{}, { transcriptView: "compact" }, detailed, verbose]) {
    const project = createChatRowsCache();
    const data = state(
      [
        user(1),
        calls(2, tool("older")),
        message(3, "old answer"),
        user(5, { turn: 2 }),
        message(6, "", {
          id: "live-6",
          turn: 2,
          streaming: true,
          reasoning: "one",
          tools: [tool("live")],
        }),
      ],
      {
        running: true,
        turns: [trace(1, 4), trace(5, null, null)],
        queue: [pending("later")],
      },
    );
    const first = project(structuredClone(data), prefs);
    for (const delta of [
      { reasoning: "two" },
      { text: "- list" },
      { text: "- list\n\n```ts\nlet n = 1;\n```" },
      { text: "replacement", reasoning: null },
      { reasoningTranslated: "翻译" },
      { text: "" },
    ]) {
      Object.assign(data.items.at(-1), delta);
      const fresh = structuredClone(data);
      const rows = project(fresh, prefs);
      assert.deepEqual(rows, deriveRows(fresh, prefs));
      assert.equal(rows[1], first[1]);
      assert.equal(rows.at(-1), first.at(-1));
    }
    assert.equal(first.at(-1).prompt.requestId, "later");
  }
});

test("equal session re-entry, old and live tool updates, approvals and cards never retain stale sources", () => {
  const project = createChatRowsCache();
  const data = state(
    [
      user(1),
      calls(2, tool("earlier", "read", { status: "running" })),
      message(3, "answer", {
        id: "live-3",
        streaming: true,
        tools: [tool("live", "read", { status: "running" })],
      }),
    ],
    { running: true },
  );
  const check = () => {
    const fresh = structuredClone(data);
    const rows = project(fresh, verbose);
    assert.deepEqual(rows, deriveRows(fresh, verbose));
    return { rows, fresh };
  };
  let prior = check().rows;
  for (const sessionId of ["other", "session"]) {
    data.sessionId = sessionId;
    const { rows } = check();
    assert.notEqual(rows[0], prior[0]);
    prior = rows;
  }
  data.items[1].tools[0].status = "done";
  data.items[2].text = "revised";
  check();
  data.approvals = [{ eventId: "approval", callId: "live" }];
  assert.deepEqual(check().rows[2].call.approvals, data.approvals);
  data.approvals = [];
  data.items[2].tools[0].status = "done";
  check();
  data.items[2].tools[0].resultMeta = { "dsh-go/media": { items: [{ path: "a.png" }] } };
  check();
  data.items[2].dshUiBlocks = [{ kind: "chart", value: 1 }];
  for (let i = 0; i < 2; i++) {
    const { rows, fresh } = check();
    assert.equal(rows.at(-1).item.dshUiBlocks[0], fresh.items[2].dshUiBlocks[0]);
  }
  data.items[0].dshUiBlocks = [{ kind: "form" }];
  check();
  const { rows, fresh } = check();
  assert.equal(rows[0].item.dshUiBlocks[0], fresh.items[0].dshUiBlocks[0]);
});

test("an approval remains available in a closed turn; step cache never reuses stale policy or reasoning", () => {
  const approvals = [{ eventId: "q", callId: "a" }];
  const data = state([calls(1, tool("a")), message(2, "reply")], { approvals });
  const rows = deriveRows(data);
  assert.equal(rows[0].collapsible, false);
  assert.deepEqual(rows[1].call.approvals, approvals);
  const project = createChatRowsCache();
  const snapshot = state([message(1, "", { streaming: true, reasoning: "first" })], { running: true });
  const first = project(snapshot);
  const second = structuredClone(snapshot);
  second.items[0].reasoning = "second";
  assert.equal(project(second)[0].detail, "second");
  assert.equal(first[0].detail, "first");
  assert.equal(project(second, { transcriptView: "compact" })[0].detail, "");
  const reply = structuredClone(second);
  reply.items[0].text = "A";
  assert.equal(project(reply)[0].key, first[0].key);
  assert.equal(project(second, detailed)[0].kind, "assistant");
  assert.equal(project(second, { transcriptView: "normal" }), project(second, detailed));
});

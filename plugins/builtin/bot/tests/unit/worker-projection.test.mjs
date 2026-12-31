import { test } from "node:test";
import assert from "node:assert/strict";
import { chatRows, workerCards } from "../../app/conversation/conversation-rows.ts";
import {
  afterClose,
  arrangeTabs,
  moveTab,
  workerId,
  workerKey,
} from "../../app/details/panel-tabs.ts";
import { asksUser, reportFiles, visibleWorkerReceipt, workerHistory } from "../../shared/worker.ts";

const project = (items) => chatRows({ items, sessionId: "current" }, (zh, en) => en);
const task = {
  id: "a",
  botId: "bot",
  status: "completed",
  revision: 3,
  report: { summary: "replied" },
  parentSessionId: "current",
  parentTurn: 1,
};
const target = { kind: "bot", id: "bot", sessionId: "current" };

test("receipts follow the matching session's last row, questions remain at the tail", () => {
  const projection = project([
    { kind: "user", text: "earlier", sessionId: "previous", turn: 1 },
    { kind: "user", text: "now", sessionId: "current", turn: 1 },
    { kind: "bot", text: "reply", sessionId: "current", turn: 1 },
    { kind: "user", text: "more", sessionId: "current", turn: 2 },
  ]);
  const workers = [
    task,
    task,
    { ...task, id: "b", parentSessionId: "previous" },
    { ...task, id: "c", status: "needs_input" },
    { ...task, id: "d", resultTurn: null, resultSessionId: "current" },
    { ...task, id: "other", botId: "other" },
    { ...task, id: "old", parentSessionId: "other" },
    { ...task, id: "room", roomId: "room" },
    { ...task, id: "unknown", parentTurn: 5 },
  ];
  const { cards, rows } = workerCards(projection, { ...target, workers }, "current");
  assert.deepEqual(
    rows.map((row) => cards.get(row.key)?.id ?? row.item.text),
    ["earlier", "b", "now", "reply", "a", "more", "c", "d"],
  );
  const old = workerCards(project([]), { ...target, workers }, "previous");
  assert.equal(old.cards.size, 0);
  const room = workerCards(
    projection,
    { kind: "room", id: "room", members: ["bot"], workers },
    "current",
  );
  assert.deepEqual(
    [...room.cards.values()].map((w) => w.id),
    ["room"],
  );
});

test("combined answers suppress receipts except failures and unverified work", () => {
  assert.equal(visibleWorkerReceipt({ ...task, delivery: "synthesize" }), false);
  const partial = { ...task, status: "partial", delivery: "aggregate" };
  assert.equal(visibleWorkerReceipt(partial), true);
  assert.equal(visibleWorkerReceipt({ ...partial, batchClosed: true }), false);
  assert.equal(
    visibleWorkerReceipt({ ...partial, batchClosed: true, report: { errors: 1 } }),
    true,
  );
  assert.equal(visibleWorkerReceipt({ ...partial, status: "failed", batchClosed: true }), true);
  assert.equal(asksUser({ ...task, status: "blocked", report: { askRouter: true } }), false);
  assert.equal(asksUser({ ...task, status: "needs_input" }), true);
});

test("Worker attachment lists preserve quoted spaces, deduplicate, and reject mixed prose", () => {
  assert.deepEqual(reportFiles("- out.md\n* `name with space.pdf`; out.md, C:\\work\\table.csv"), [
    "out.md",
    "name with space.pdf",
    "C:\\work\\table.csv",
  ]);
  for (const text of [
    "out.md, wrote to data.pdf",
    "https://example.org/n.pdf",
    "artifact directory",
    "logs/",
  ])
    assert.deepEqual(reportFiles(text), []);
});

test("inspection groups completed tool steps and excludes the live operation and echoed report", () => {
  const rows = [
    { role: "tool", text: "old" },
    { role: "request", text: "request" },
    { role: "tool", text: "ok", ok: true },
    { role: "tool", text: "fail", ok: false },
    { role: "tool", text: "live" },
    { role: "answer", text: "replied" },
  ];
  const history = workerHistory(rows, { ...task, status: "running" });
  assert.deepEqual(history, [
    { role: "tools", steps: [rows[0]] },
    rows[1],
    { role: "tools", steps: rows.slice(2, 4) },
  ]);
  assert.equal(workerHistory(rows, task)[2].steps.length, 3);
});

test("Worker and side tabs preserve saved positions and close to the previous live tab", () => {
  const keys = ["", workerKey(""), "side", workerKey("a"), workerKey("b")];
  assert.equal(workerId(keys[1]), "");
  assert.equal(workerId(keys[2]), undefined);
  assert.equal(workerId(keys[3]), "a");
  const order = moveTab(keys, keys[4], keys[1]);
  assert.deepEqual(order, ["", keys[4], keys[1], "side", keys[3]]);
  assert.deepEqual(
    arrangeTabs(
      ["other", ...keys].map((key) => ({ key })),
      order,
    ).map((tab) => tab.key),
    [...order, "other"],
  );
  assert.equal(afterClose(keys, [keys[1], "gone", keys[3]], keys[3]), keys[1]);
  assert.equal(afterClose(keys, [], keys[3]), keys[4]);
  assert.equal(afterClose(keys, [], keys[4]), keys[3]);
});

test("voice headers are hidden in user text, including both long note orders, without changing model replies", () => {
  const voice = "[Live voice · 09:30]\r\n";
  const note = "[A long message: 6000 characters. long note]\n";
  for (const prefix of [voice, note + voice, voice + note]) {
    const page = project([
      { kind: "user", text: prefix + "hello", file: { attachmentId: "a" } },
      { kind: "bot", text: voice + "literal" },
    ]);
    assert.equal(page.rows[0].item.text, "hello");
    assert.equal(page.rows[1].item.text, voice + "literal");
  }
});

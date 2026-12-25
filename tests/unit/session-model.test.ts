import assert from "node:assert/strict";
import { test } from "bun:test";
import { filterEntries, previewColumns, sessionEntries, treeRows, windowOf, workspaceRail } from "../../apps/tui/pages/session-model.ts";

test("the workspace rail keeps pins, then running sessions, then recency, without mutating history", () => {
  const sessions = [
    { id: "recent", updatedAt: 4 }, { id: "old", updatedAt: 1 }, { id: "live", updatedAt: 2, state: "running" },
    { id: "pin", updatedAt: 0, pinned: true }, { id: "archived", pinned: true, archived: true },
  ].map(s => ({ cwd: "C:\\work", pinned: false, state: "idle", ...s }));
  const [rail] = workspaceRail([{ id: "w", path: "C:/work/", name: "Work", order: 1 }], sessions);
  assert.equal(rail.registered, true);
  assert.deepEqual(rail.sessions.map(s => s.id), ["pin", "live", "recent", "old"]);
  assert.equal(sessions[0].id, "recent");
  assert.equal(workspaceRail([], sessions)[0].registered, false);
});

const nodes = [{ id: "a", title: "Alpha" }, { id: "b", title: "Beta", parentId: "a" }];
const item = (seq, role, text, extra = {}) => ({ id: String(seq), turn: 1, seq, role, text, tools: [], ...extra });
const transcript = {
  sessionId: "a", backend: "dsh", turns: [{ turn: 1, startSeq: 1, endSeq: 6 }], items: [
    item(2, "user", "first prompt"), item(3, "assistant", "", { tools: [{ name: "read" }] }),
    item(4, "tool", "read result"), item(5, "assistant", "complete", { forkAtSeq: 6 }),
    item(7, "user", "outside turn", { forkAtSeq: 0 }), item(8, "developer", "notice"),
    item(20, "assistant", "live", { streaming: true, forkAtSeq: 21 }),
  ],
};

test("node actions require a real anchor from the currently followed DSH log", () => {
  const entries = sessionEntries(nodes, "a", transcript);
  assert.deepEqual(entries.filter(e => e.mode).map(e => [e.item.seq, e.mode]), [[2, "turn"], [5, "reply"], [7, "message"]]);
  assert.equal(sessionEntries(nodes, "b", transcript).length, 2);
  assert.equal(sessionEntries(nodes, "a", { ...transcript, backend: "shell" }).some(e => e.mode), false);
  assert.equal(sessionEntries(nodes, "a", { ...transcript, turns: [] }).find(e => e.item?.seq === 2).mode, undefined);
  assert.equal(entries.at(-1).node.id, "b");
  assert.equal(entries.at(-1).item, undefined);
});

test("node filters, exact sequence matching, width thresholds and short viewports", () => {
  const entries = sessionEntries(nodes, "a", transcript);
  const seqs = (filter, text = "") => filterEntries(entries, filter, text).filter(e => e.item).map(e => e.item.seq);
  assert.deepEqual(seqs("default", "#2"), [2]);
  assert.deepEqual(seqs("default", "T1 ALPHA read"), [3, 4]);
  assert.deepEqual(seqs("user-only"), [2, 7]);
  assert.deepEqual(seqs("no-tools"), [2, 5, 7, 20]);
  assert.deepEqual(seqs("all", "notice"), [8]);
  assert.deepEqual([99, 100, 160].map(previewColumns), [0, 38, 52]);
  assert.deepEqual(windowOf(entries, 3, 0), [entries[3]]);
  assert.equal(treeRows([{ id: "a", parentId: "b" }, { id: "b", parentId: "a" }]).length, 2);
});

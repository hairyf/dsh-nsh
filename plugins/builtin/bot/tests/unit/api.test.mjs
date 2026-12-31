import { test } from "node:test";
import assert from "node:assert/strict";
import { botApi, approvals, mergeHead } from "../../shared/api.ts";
test("live approvals track session and room without a revision bump", async () => {
  const work = {
    approvals: [
      { id: "a", sessionId: "s", tool: "read" },
      { id: "b", roomId: "g", tool: "write" },
    ],
  };
  const api = botApi({
    requestAsync: async () => ({ ok: true, value: { unchanged: true, revision: 1, work } }),
  });
  const team = await api.state({ bots: [], revision: 1 });
  assert.deepEqual(approvals(team, { kind: "bot", id: "x", name: "x" }, "s"), [work.approvals[0]]);
  assert.deepEqual(approvals(team, { kind: "room", id: "g", name: "g" }), [work.approvals[1]]);
  assert.deepEqual(approvals(team, { kind: "agent", id: "x", name: "x" }), []);
});
test("mobile actions use the bridge and require approval acknowledgement", async () => {
  const requests = [];
  const api = botApi({
    requestAsync: async (method, { path, body }) => {
      assert.equal(method, "dsh/http");
      assert.equal(path, "/api/bot");
      requests.push(body);
      return { ok: true, value: requests.length < 5 };
    },
  });
  await api.decide("a", "allow");
  await api.decide("b", "reject");
  await api.usage("x");
  await api.stopMember("g", "x");
  assert.deepEqual(requests, [
    { endpoint: "approval-answer", payload: { id: "a", choice: "allow" } },
    { endpoint: "approval-answer", payload: { id: "b", choice: "reject" } },
    { endpoint: "usage-summary", payload: { botId: "x" } },
    { endpoint: "stop-member-work", payload: { roomId: "g", botId: "x" } },
  ]);
  await assert.rejects(api.decide("a", "allow"));
});
test("rolling head keeps earlier cursor, replaces changed items, resets on gap or session change", () => {
  const prev = {
    sessionId: "s",
    cursor: { beforeSeq: 1 },
    items: [
      { kind: "user", seq: 1 },
      { kind: "bot", seq: 2, text: "old" },
    ],
  };
  const next = {
    sessionId: "s",
    cursor: { beforeSeq: 2 },
    items: [
      { kind: "bot", seq: 2, text: "new" },
      { kind: "user", seq: 3 },
    ],
  };
  const merged = mergeHead(prev, next);
  assert.deepEqual(merged, { ...prev, items: [prev.items[0], ...next.items] });
  assert.deepEqual(mergeHead(merged, next), merged);
  for (const reset of [
    { ...next, sessionId: "s2" },
    { ...next, items: next.items.slice(1) },
    { ...next, cursor: null },
  ])
    assert.equal(mergeHead(prev, reset), reset);
});
import { pendingItems, inboxTarget } from "../../shared/api.ts";
test("host inbox is authoritative even empty; fallback includes questions and actionable approvals", () => {
  const team = {
    bots: [{ id: "x", sessionId: "s" }],
    questions: { s: { id: "q", question: "Why?" } },
    work: {
      approvals: [
        { id: "no", answerable: false },
        { id: "yes", answerable: true },
      ],
    },
  };
  assert.deepEqual(
    pendingItems(team).map((i) => i.id),
    ["question:q", "approval:yes"],
  );
  assert.deepEqual(pendingItems({ ...team, inbox: { items: [] } }), []);
  const item = { id: "goal:g", group: "decide", kind: "goal", roomId: "g", botId: "x" };
  assert.deepEqual(
    pendingItems({ ...team, inbox: { items: [item, { id: "oops", group: "bad" }] } }),
    [item],
  );
  const targets = [
    { kind: "bot", id: "x" },
    { kind: "room", id: "g" },
  ];
  assert.equal(inboxTarget(item, targets), targets[1]);
  assert.equal(inboxTarget({ ...item, kind: "secret" }, targets), undefined);
  assert.equal(inboxTarget({ ...item, roomId: "removed" }, targets), undefined);
});
test("memory edits preserve original text, scope, topic and owner; pin does not set hidden", async () => {
  const requests = [];
  const api = botApi({
    requestAsync: async (_, { body }) => {
      requests.push(body);
      return { ok: true, value: { entries: [] } };
    },
  });
  const bot = { kind: "bot", id: "b" },
    room = { kind: "room", id: "r" };
  await api.memory(bot);
  await api.saveMemory(room, "new");
  await api.saveMemory(bot, "after", { text: "before", scope: "own", topic: "Topic" });
  await api.pin("r", false);
  assert.deepEqual(requests, [
    { endpoint: "memory-view", payload: { botId: "b" } },
    { endpoint: "memory-add", payload: { roomId: "r", scope: "own", topic: null, text: "new" } },
    {
      endpoint: "memory-edit",
      payload: { botId: "b", scope: "own", topic: "Topic", text: "before", next: "after" },
    },
    { endpoint: "set-flags", payload: { id: "r", pinned: false } },
  ]);
  assert.throws(() => api.memory({ kind: "agent", id: "a" }));
});
test("team management preserves null resets and explicit model choice", async () => {
  const requests = [];
  const api = botApi({
    requestAsync: async (_, { body }) => {
      requests.push(body);
      return { ok: true, value: true };
    },
  });
  await api.update({ kind: "room", id: "r" }, { admin: null, permission: null, mode: "everyone" });
  await api.create("Atlas", undefined, "provider/model");
  await api.update({ kind: "bot", id: "b" }, { private: true, effort: null });
  await api.prefs({ learning: false });
  await api.efforts("provider/model");
  await api.duplicate("b");
  await api.remove({ kind: "room", id: "r" });
  assert.deepEqual(requests, [
    {
      endpoint: "update-room",
      payload: { id: "r", admin: null, permission: null, mode: "everyone" },
    },
    { endpoint: "create-bot", payload: { name: "Atlas", model: "provider/model" } },
    { endpoint: "update-bot", payload: { id: "b", private: true, effort: null } },
    { endpoint: "set-prefs", payload: { learning: false } },
    { endpoint: "efforts", payload: { ref: "provider/model" } },
    { endpoint: "duplicate-bot", payload: { id: "b" } },
    { endpoint: "delete-room", payload: { id: "r" } },
  ]);
});

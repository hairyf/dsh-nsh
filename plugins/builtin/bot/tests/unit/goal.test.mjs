import { test } from "node:test";
import assert from "node:assert/strict";
import { botApi } from "../../shared/api.ts";
import { goalFor } from "../../app/goals/goal-model.ts";

const t = (zh) => zh;
const target = { kind: "room", id: "room", sessionId: "part-2", name: "group" };
const bots = [
  { id: "a", name: "A" },
  { id: "b", name: "B" },
];
const goal = {
  id: "g",
  title: "Release",
  status: "active",
  current: 1,
  stages: [
    { title: "Design", status: "passed", evidence: "Approved" },
    { title: "Deploy", status: "active", tasks: [{ botId: "b", task: "Ship", status: "pending" }] },
  ],
};
const state = (g) => ({ revision: 1, bots, rooms: [{ ...target, admin: "a", goal: g }] });
const view = (patch) => goalFor({ team: state({ ...goal, ...patch }), target, t });

test("only the live room in state supplies a goal, not the selection, part or task board", () => {
  const stale = { ...target, goal };
  assert.equal(goalFor({ team: state(undefined), target: stale, t }), null);
  assert.equal(goalFor({ team: state(goal), target: { ...target, kind: "bot" }, t }), null);
  assert.equal(goalFor({ team: state(goal), target: { ...target, id: "other" }, t }), null);
  const live = goalFor({ team: state(goal), target: { ...target, sessionId: "part-3" }, t });
  assert.equal(live.title, goal.title);
  assert.equal(live.admin, "A");
  assert.equal(live.at, 1);
  assert.equal(live.barLabel, "Deploy");
  assert.deepEqual([live.number, live.count], [2, 2]);
  assert.deepEqual(live.segments, ["done", "current"]);
});

test("reported or done tasks and even the final passed stage do not mean goal reached", () => {
  for (const status of ["reported", "done"]) {
    const v = view({
      stages: [goal.stages[0], { ...goal.stages[1], tasks: [{ botId: "b", status }] }],
    });
    assert.equal(v.barLabel, "验收中 · Deploy");
    assert.deepEqual(v.segments, ["done", "checking"]);
  }
  const finished = { current: 2, stages: goal.stages.map((s) => ({ ...s, status: "passed" })) };
  const final = view(finished);
  assert.equal(final.barLabel, "总验收");
  assert.equal(final.at, -1);
  assert.deepEqual(final.segments, ["done", "done"]);
  const complete = view({ ...finished, status: "complete" });
  assert.equal(complete.barLabel, "已达成");
  assert.deepEqual([complete.number, complete.count], [2, 2]);
  assert.deepEqual(complete.faces, []);
});

test("draft, pause, idle and stop follow the upstream precedence and stage counts", () => {
  const draft = view({ status: "drafting", current: -1, stages: [] });
  assert.equal(draft.number, undefined);
  assert.equal(draft.barLabel, "正在和你对齐目标");
  assert.equal(view({ idle: true }).barLabel, "等你 · Deploy");
  assert.equal(view({ idle: true, current: 2 }).barLabel, "等你处理");
  const paused = view({ status: "paused", idle: true });
  assert.equal(paused.barLabel, "已暂停 · Deploy");
  assert.deepEqual(paused.segments, ["done", "paused"]);
  assert.equal(view({ status: "paused", current: 2 }).barLabel, "已暂停");
  const stopped = view({ status: "stopped" });
  assert.equal(stopped.barLabel, "已终止");
  assert.equal(stopped.number, 1);
  assert.deepEqual(stopped.segments, ["done", "todo"]);
});

test("state → unchanged live work → cleared goal: members are scoped and deduplicated", async () => {
  const tasks = [
    { botId: "a", status: "pending" },
    { botId: "a", status: "pending" },
    { botId: "missing" },
    { botId: "b", status: "working" },
  ];
  const replies = [
    state({ ...goal, stages: [goal.stages[0], { ...goal.stages[1], tasks }] }),
    { unchanged: true, work: { rooms: { other: [{ botId: "a" }] } } },
    { unchanged: true, work: { rooms: { room: [{ botId: "a" }] } } },
    { ...state(undefined), revision: 2 },
  ];
  const api = botApi({ requestAsync: async () => ({ ok: true, value: replies.shift() }) });
  let team = await api.state();
  team = await api.state(team);
  const v = goalFor({ team, target, t });
  assert.deepEqual(v.faces, [
    { bot: bots[0], working: false },
    { bot: bots[1], working: true },
  ]);
  assert.equal(v.stages[1].tasks.length, 4);
  team = await api.state(team);
  assert.equal(goalFor({ team, target, t }).faces[0].working, true);
  team = await api.state(team);
  assert.equal(goalFor({ team, target, t }), null);
});

test("goal commands use the authorized bot bridge, room and expected goal id", async () => {
  const requests = [];
  const api = botApi({
    requestAsync: async (method, { path, body }) => {
      assert.equal(method, "dsh/http");
      assert.equal(path, "/api/bot");
      requests.push(body);
      return body.payload.goalId === "old"
        ? { ok: false, error: { message: "The goal has changed. Look again." } }
        : { ok: true, value: state(goal) };
    },
  });
  await api.goalDraft("room", "brief");
  assert.deepEqual(requests.pop(), {
    endpoint: "goal-draft",
    payload: { roomId: "room", text: "brief" },
  });
  for (const action of ["pause", "resume", "stop", "clear"]) {
    await api.goalControl("room", "g", action);
    assert.deepEqual(requests.pop(), {
      endpoint: "goal-control",
      payload: { roomId: "room", goalId: "g", action },
    });
  }
  await api.goalControl("room", "g", "pause", true);
  assert.equal(requests.pop().payload.stopWork, true);
  await assert.rejects(api.goalControl("room", "old", "stop"), /goal has changed/);
});

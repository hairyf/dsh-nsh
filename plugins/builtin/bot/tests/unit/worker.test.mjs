import { test } from "node:test";
import assert from "node:assert/strict";
import { botApi } from "../../shared/api.ts";
import { teamRouting, workerLabel, workerSelection, restChoices } from "../../shared/worker.ts";
import { chatRows } from "../../app/conversation/conversation-rows.ts";

test("alpha.5 enables team routing without changing alpha.1 or .2 controls", () => {
  for (const current of ["0.5.0-alpha.1", "0.5.0-alpha.2", "0.4.0"])
    assert.equal(teamRouting({ releaseNotes: { current } }), false);
  for (const current of ["0.5.0-alpha.5", "0.5.0-alpha.10", "0.5.0", "1.0.0"])
    assert.equal(teamRouting({ releaseNotes: { current } }), true);
  assert.deepEqual(restChoices(12), [0, 4, 8, 12, 24, 72]);
  assert.deepEqual(restChoices(0), [0, 4, 8, 24, 72]);
});

test("Worker level belongs to the selected profile, team model or primary Bot", () => {
  const team = {
    prefs: {
      workerConfig: {
        defaultModel: "api/a",
        defaultEffort: "high",
        profiles: [{ id: "research", model: "api/a" }],
      },
    },
    models: [
      { name: "Model A", ref: "api/a", reasoning: { efforts: [{ id: "high", name: "High" }] } },
    ],
  };
  const bot = { model: "api/b", effort: "low" };
  assert.equal(workerSelection(team, bot, {}).effort, "high");
  assert.equal(workerSelection(team, bot, { profile: "research" }).effort, undefined);
  assert.equal(workerSelection(team, bot, { model: "api/b" }).effort, "low");
  assert.equal(workerSelection(team, bot, { model: "api/c" }).effort, undefined);
  assert.equal(workerSelection(team, bot, { effort: null }).effort, null);
  assert.equal(workerLabel(team, "api/a", "high"), "Model A · High");
});

test("work-mode, routing deltas and Worker operations use confirmed, scoped host requests", async () => {
  const requests = [];
  const api = botApi({
    requestAsync: async (_, { body }) => {
      requests.push(body);
      return { ok: true, value: true };
    },
  });
  const worker = { id: "ws_example", botId: "b", roomId: "r", revision: 3 };
  await api.setAllWorkMode("router");
  await api.workerChange({ model: "api/m", effort: null });
  await api.workerPage({ kind: "room", id: "r" }, { workerId: worker.id });
  await api.startWorker("b", "review", "req", { profile: "review" });
  await api.inspectWorker(worker);
  await api.sendWorker(worker, "more", "next");
  await api.stopWorker(worker);
  const scope = { botId: "b", roomId: "r", workerId: worker.id };
  assert.deepEqual(requests, [
    { endpoint: "set-all-work-mode", payload: { workMode: "router", changeWorkMode: true } },
    { endpoint: "set-prefs", payload: { workerChange: { model: "api/m", effort: null } } },
    { endpoint: "worker-page", payload: { roomId: "r", workerId: worker.id } },
    {
      endpoint: "worker-start",
      payload: { botId: "b", goal: "review", requestId: "req", profile: "review" },
    },
    { endpoint: "worker-inspect", payload: scope },
    {
      endpoint: "worker-send",
      payload: { ...scope, revision: 3, message: "more", requestId: "next" },
    },
    { endpoint: "worker-stop", payload: { ...scope, revision: 3 } },
  ]);
  const workers = [{ id: worker.id, title: "Review" }];
  const { rows, messages } = chatRows(
    {
      items: [
        { kind: "relay", reply: { kind: "worker", workers } },
        { kind: "relay", reply: { kind: "worker", workers: [] } },
        { kind: "event", event: "worker", workerId: worker.id },
      ],
    },
    (_, en) => en,
  );
  assert.equal(rows.length, 3);
  assert.equal(messages.get(rows[2].key).workerId, worker.id);
  assert.deepEqual(messages.get(rows[0].key).reply.workers, workers);
});

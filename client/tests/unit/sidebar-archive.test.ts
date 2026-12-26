import assert from "node:assert/strict";
import { test } from "bun:test";
import { requestArchive } from "../../app/features/sessions/archive";
import type { RpcResult } from "../../shared/domain-types";

const session = { id: "a", title: "Test", archived: false };
const active: RpcResult<"sessions/archive"> = {
  flag: "session-active", sessionId: "a", owner: "host-1",
  activity: [{ kind: "turn" }, { kind: "subagent", items: [{ id: "agent", label: "Review" }] },
    { kind: "job", items: [{ id: "build" }] }, { kind: "schedule" }, { kind: "custom" }],
};
const ack = { sessionId: "a", value: true, flag: "archive" } as const;
const en = (_zh: string, english: string) => english;

test("cancel leaves running work alone, including jobs on apparently idle sessions", async () => {
  const calls: unknown[] = [];
  const prompt = await requestArchive(session, en, async params => { calls.push(params); return active; }, () => assert.fail());
  assert.match(prompt!.description!, /won’t restart/);
  assert.match(prompt!.details!, /Current response.*Subagents .*Review.*Background jobs .*build.*Scheduled tasks.*custom/s);
  assert.deepEqual(calls, [{ sessionId: "a", value: true }]);
});

test("only explicit confirmation stops on the same host; require matching acknowledgement", async () => {
  for (const reply of [null, active, { ...ack, sessionId: "b" }, { ...ack, value: false }, ack]) {
    const calls: unknown[] = [];
    const applied: unknown[] = [];
    const prompt = await requestArchive(session, zh => zh, async params => {
      calls.push(params);
      return params.stopActivity ? reply : active;
    }, (...args) => applied.push(args));
    assert.equal(prompt!.action, "停止并归档");
    assert.match(prompt!.details!, /子代理.*后台任务/s);
    assert.equal(await prompt!.onConfirm(""), reply === ack);
    assert.deepEqual(calls[1], { sessionId: "a", value: true, owner: "host-1", stopActivity: true });
    assert.deepEqual(applied, reply === ack ? [["a", true]] : []);
  }
});

test("idle archive and unarchive are immediate, mismatched refusal is ignored", async () => {
  for (const value of [true, false]) {
    const applied: unknown[] = [];
    assert.equal(await requestArchive({ ...session, archived: !value }, en, async params => {
      assert.deepEqual(params, { sessionId: "a", value });
      return { ...ack, value };
    }, (...args) => applied.push(args)), null);
    assert.deepEqual(applied, [["a", value]]);
  }
  assert.equal(await requestArchive(session, en, async () => ({ ...active, sessionId: "b" }), () => assert.fail()), null);
});

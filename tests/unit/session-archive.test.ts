import assert from "node:assert/strict";
import { test } from "bun:test";
import { archiveAcknowledged, archiveRequest, canArchive } from "../../apps/tui/pages/session-archive.ts";
import { workspaceRail } from "../../apps/tui/pages/session-model.ts";

const row = { id: "A", backend: "dsh", state: "idle", heldByPid: null, archived: false, title: "Title", updatedAt: 1, cwd: "/wd" } as const;
const review = { row, owner: "host-1" };

test("archive excludes offline, current, occupied, busy and foreign sessions", () => {
  assert.equal(canArchive(row, null, true), true);
  assert.equal(canArchive(row, null, false), false);
  assert.equal(canArchive(row, row.id, true), false);
  for (const fields of [{ backend: "shell" }, { backend: "unknown" }, { heldByPid: 99 },
    { state: "running" }, { state: "waiting-question" }, { state: "waiting-approval" }] as const) {
    assert.equal(canArchive({ ...row, ...fields }, null, true), false);
  }
});

test("archive confirmation binds identity, version, partition and host; never stops activity", () => {
  assert.deepEqual(archiveRequest(review, row, null, true), { sessionId: "A", value: true, owner: "host-1", stopActivity: false });
  const archived = { ...row, archived: true };
  assert.equal(archiveRequest({ ...review, row: archived }, archived, null, true)?.value, false);
  for (const owner of ["", "shell", " "]) assert.equal(archiveRequest({ ...review, owner }, row, null, true), null);
  for (const changed of [undefined, archived, { ...row, id: "B" }, { ...row, title: "changed" },
    { ...row, updatedAt: 2 }, { ...row, state: "running" }] as const) {
    assert.equal(archiveRequest(review, changed, null, true), null);
  }
  const reply = { sessionId: "A", value: true, flag: "archive" };
  assert.ok(archiveAcknowledged(review, reply));
  for (const wrong of [null, { ...reply, value: false }, { ...reply, flag: "pin" }, { ...reply, sessionId: "B" }]) {
    assert.equal(archiveAcknowledged(review, wrong), false);
  }
});

test("show archived reveals only DSH history, including unregistered directories", () => {
  const rows = [{ ...row, archived: true }, { ...row, id: "B", backend: "shell", archived: true }];
  assert.equal(workspaceRail([], rows).length, 0);
  assert.deepEqual(workspaceRail([], rows, true)[0].sessions.map(s => s.id), ["A"]);
});

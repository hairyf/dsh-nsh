import assert from "node:assert/strict";
import { test } from "bun:test";
import { recentKey, runningSession, treeRows, visibleSessions, workspaceGroups } from "../../app/features/sessions/workspace-tree";
import type { SessionSummary, WorkspaceRecord } from "../../shared/domain-types";

function row(id: string, updatedAt: number, patch: Partial<SessionSummary> = {}): SessionSummary {
  return { id, updatedAt, state: "idle", workspaceId: "ws", archived: false, pinned: false, ...patch } as SessionSummary;
}

test("active turns enter Recent before truncation; pins only reorder the visible idle rows", () => {
  const sessions = visibleSessions([
    row("new", 90), row("other", 80), row("pin", 70, { pinned: true }), row("older", 60),
    row("old-pin", 50, { pinned: true }), row("run", 10, { state: "running", pinned: true }),
    row("ask", 20, { state: "waiting-question" }),
  ], "all", false);
  const recent = { id: recentKey, name: "Recent", sessions, pinned: false };
  const groups = workspaceGroups(sessions, [{ id: "ws", path: "/ws" } as WorkspaceRecord], [],
    { manual: false, archived: false, pinned: [], order: [] });
  const rows = treeRows(recent, groups, { ws: true }, false, "", false);
  const ids = (nested: boolean) => rows.flatMap(r => r.kind === "session" && r.nested === nested ? [r.session.id] : []);
  assert.deepEqual(ids(false), ["ask", "run", "pin", "new", "other"]);
  assert.deepEqual(ids(true), ["ask", "run", "pin", "old-pin", "new", "other", "older"]);
});

test("ties break by ID and archived turns never display as running", () => {
  const archived = row("archived", 30, { archived: true, state: "running" });
  const rows = [archived, row("b", 10, { state: "running" }), row("a", 10, { state: "waiting-approval" })];
  assert.deepEqual(visibleSessions(rows, "all", true).map(s => s.id), ["a", "b", "archived"]);
  assert.deepEqual(visibleSessions(rows, "running", true), rows.filter(runningSession));
  assert.equal(runningSession(archived), false);
  assert.deepEqual(visibleSessions(rows, "pending", false).map(s => s.id), ["a"]);
});

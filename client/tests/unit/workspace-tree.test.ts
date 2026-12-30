import assert from "node:assert/strict";
import { test } from "bun:test";
import { recentKey, recentSessions, runningSession, toggleGroupPin, treeRows, visibleSessions, workspaceGroups, type TreeOptions } from "../../app/features/sessions/workspace-tree";
import type { SessionSummary, WorkspaceRecord } from "../../shared/domain-types";
import { sshKey, sshLocation, workspaceLabel } from "../../shared/ssh-workspace";

function row(id: string, updatedAt: number, patch: Partial<SessionSummary> = {}): SessionSummary {
  return { id, updatedAt, state: "idle", workspaceId: "ws", archived: false, pinned: false, ...patch } as SessionSummary;
}

test("Recent skips inactive blank rows, sub-sessions, archives and mode-owned chats before counting", () => {
  const blank = { projectionValues: { blank: true } };
  const rows = visibleSessions([
    row("blank", 9, { ...blank, pinned: true }),
    row("child", 8, { parentSessionId: "parent", state: "running" }),
    row("archived", 7, { archived: true }),
    row("private", 6, { state: "running" }),
    row("creating", 5, blank),
    row("waiting", 4, { ...blank, state: "waiting-approval" }),
    row("question", 3, { ...blank, state: "waiting-question" }),
    row("running", 2, { ...blank, state: "running" }),
    row("old", 1, { messageCount: 0 }),
    row("unassigned", 0, { workspaceId: null }),
  ], "all", true);
  const sessions = recentSessions(rows, [project("ws", "Shared", 0)], "creating", [new Set(["private"])]);
  assert.deepEqual(sessions.map(s => s.id), ["waiting", "question", "running", "creating", "old", "unassigned"]);
  const recent = { id: recentKey, name: "Recent", sessions, pinned: false };
  assert.deepEqual(treeRows(recent, [], {}, false, "", false).at(-1), { kind: "more", key: "more", remaining: 1 });
  assert.equal(rows.length, 10);
});

test("expanding Recent keeps the full eligible history across projects", () => {
  const history = Array.from({ length: 246 }, (_, index) => row(String(index), 246 - index));
  const sessions = recentSessions(history, [], null, []);
  const recent = { id: recentKey, name: "Recent", sessions, pinned: false };
  const expanded = treeRows(recent, [], {}, true, "", false);
  assert.equal(expanded.filter(r => r.kind === "session").length, 246);
  assert.deepEqual(expanded.at(-1), { kind: "more", key: "more", remaining: 241 });
});

test("SSH and local folders share the sidebar without changing project or session identity", () => {
  const key = "a".repeat(64);
  const local = { id: "local", name: "app", path: "C:/work/app", order: 0 } as WorkspaceRecord;
  const ssh = {
    id: "ssh",
    name: "SSH · server · /srv/app",
    path: "C:/test/dsh-nsh/ssh-projects/" + key,
    order: 1,
  } as WorkspaceRecord;
  const groups = workspaceGroups(
    [row("remote", 10, { workspaceId: null, cwd: ssh.path.replaceAll("/", "\\") })],
    [local, ssh],
    [],
    { manual: true, archived: false, pinned: [], order: ["local", "ssh"] },
  );
  assert.deepEqual(
    groups.map((g) => [g.id, g.name, g.sessions.length]),
    [
      ["local", "app", 0],
      ["ssh", "app", 1],
    ],
  );
  assert.deepEqual(sshLocation(ssh), { host: "server", root: "/srv/app" });
  assert.equal(sshKey(ssh.path.toUpperCase()), key);
  assert.equal(workspaceLabel({ ...ssh, name: "SSH · server · /" }), "server");
  assert.equal(workspaceLabel({ ...ssh, name: "My workspace" }), "My workspace");
  assert.equal(workspaceLabel({ ...local, name: ssh.name }), ssh.name);
});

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

function project(id: string, name: string, order: number, path = `/${id}`): WorkspaceRecord {
  return { id, name, order, path, execHostId: null, gitBranch: null };
}

test("exact host titles set initial workspace pins without changing names on disk, folders or manual order", () => {
  const original = Object.freeze(project("auto", "default-workspace", 3, "D:\\Redirected\\Other"));
  const workspaces = [
    project("first", "First", 0), project("custom", "Project", 1, "/other/default-workspace"),
    project("second", "Second", 2), original, project("extra", "Registered title", 4),
    project("similar", "default-workspace (2)", 5),
  ];
  const folders = [{ id: "folder", name: "default-workspace", sessionIds: [], icon: "" }];
  const legacy: TreeOptions = { manual: true, archived: false, pinned: ["first", "second"], order: ["second", "custom", "first"] };
  const groups = (options: TreeOptions, title = "默认工作区") =>
    workspaceGroups([], workspaces, folders, options, title, new Set(["Registered title"]));
  const initial = groups(legacy);
  assert.deepEqual(initial.filter(g => g.pinned).map(g => g.id), ["second", "first", "auto", "extra"]);
  assert.deepEqual(initial.filter(g => !g.pinned).map(g => g.name), ["Project", "default-workspace (2)", "default-workspace"]);
  const automatic = initial.find(g => g.id === "auto")!;
  assert.equal(automatic.name, "默认工作区");
  assert.equal(automatic.workspace, original);
  const saved = JSON.parse(JSON.stringify({ ...legacy, ...toggleGroupPin(legacy, automatic) }));
  const restored = groups(saved, "Default workspace").find(g => g.id === "auto")!;
  assert.equal(restored.name, "Default workspace");
  assert.equal(restored.pinned, false);
  assert.deepEqual(saved.pinned, legacy.pinned);
  const pinned = { ...saved, ...toggleGroupPin(saved, restored) };
  assert.deepEqual(pinned.unpinned, []);
  assert.deepEqual(groups(pinned), initial);
});

test("workspace search accepts displayed and stored titles, preserving visible session order and membership", () => {
  const ws = project("ws", "default-workspace", 1);
  const sessions = [row("older", 3, { title: "Other", preview: "" }), row("newer", 5, { title: "默认工作区", preview: "" }),
    row("outside", 6, { workspaceId: "outside", title: "Unrelated", preview: "" })];
  const visible = visibleSessions(sessions, "all", false);
  const recent = { id: recentKey, name: "Recent", sessions: visible, pinned: false };
  const groups = workspaceGroups(visible, [project("outside", "Other", 0), ws], [],
    { manual: false, archived: false, pinned: [], order: [] });
  assert.deepEqual(groups.map(g => g.id), ["ws", "outside"]);
  for (const query of ["默认工作区", "DEFAULT-WORKSPACE"]) {
    const result = treeRows(recent, groups, {}, false, query, false);
    assert.deepEqual(result.map(r => r.key), ["recent:newer", "recent:older"]);
  }
});

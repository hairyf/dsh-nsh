import { expect, test } from "bun:test";
import { recentSessions } from "../../../../../client/app/features/sessions/workspace-tree";
import type { SessionSummary, WorkspaceRecord } from "../../../../../client/shared/domain-types";

test("the dedicated team folder stays out of Recent even before the first team snapshot", () => {
  const workspaces = [
    { id: "bot", path: "C:\\Users\\test\\.DSH\\BOT\\WORKSPACE\\", name: "Renamed" },
    { id: "manual", path: "/projects/bot/workspace", name: "DS Bot" },
  ] as WorkspaceRecord[];
  const rows = [
    { id: "team", workspaceId: "bot" },
    { id: "orphan", cwd: "/home/test/.dsh/bot/workspace" },
    { id: "shared", workspaceId: "manual" },
    { id: "different", cwd: "/home/test/.dsh/bot/workspace-2" },
    { id: "private", workspaceId: "manual" },
  ] as SessionSummary[];
  const recent = recentSessions(rows, workspaces, null, [new Set(["private"])]);
  expect(recent.map(session => session.id)).toEqual(["shared", "different"]);
});

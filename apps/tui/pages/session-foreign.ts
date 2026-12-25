import type { ForeignRow, ForeignSelection } from "../../../shared/contracts/foreign";
import type { SessionSummary, WorkspaceRecord } from "../../../shared/domain-types";
import { normalizePath } from "./session-model";

export function foreignGroups(rows: ForeignRow[], query: string, workspaces: WorkspaceRecord[]) {
  const needle = query.trim().toLowerCase();
  const groups = new Map<string, { key: string; title: string; rows: ForeignRow[] }>();
  const names = new Map(workspaces.map(ws => [normalizePath(ws.path), ws.name]));
  for (const row of [...rows].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const key = row.cwd ? `cwd:${normalizePath(row.cwd)}` : "unknown";
    const title = names.get(normalizePath(row.cwd)) || row.cwd.split(/[\\/]/).filter(Boolean).pop() || row.cwd;
    if (![title, row.cwd, row.title].join("\n").toLowerCase().includes(needle)) continue;
    const group = groups.get(key) ?? { key, title, rows: [] as ForeignRow[] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function importRequest(source: string, row: ForeignRow): ForeignSelection {
  return { source, key: row.key, revision: row.revision, confirmed: true };
}

type Local = Pick<SessionSummary, "id" | "backend" | "state" | "heldByPid" | "archived" | "updatedAt" | "title" | "cwd">;
export function deleteRequest(row: Local, current: Local | undefined, active: string | null,
  grant: { owner: string; canDelete: boolean } | null | undefined) {
  if (!current || !row.id || row.id === active || current.id !== row.id || current.backend !== row.backend ||
      !(row.backend === "shell" || row.backend.startsWith("acp:")) || current.archived || row.archived ||
      row.heldByPid !== null || current.heldByPid !== null || current.state !== row.state ||
      !(row.state === "idle" || row.state === "error") || current.updatedAt !== row.updatedAt ||
      current.title !== row.title || current.cwd !== row.cwd || grant?.owner !== "shell" || grant.canDelete !== true) return null;
  return { sessionIds: [row.id] as [string], owner: grant.owner };
}

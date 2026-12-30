import type { ForeignRow, ForeignSelection } from "../../shared/contracts/foreign";
import type { WorkspaceRecord } from "../../shared/domain-types";
import { normalizePath } from "./session-model";
import { workspacePathLabel, workspaceTitle } from "../utils/labels.ts";

export function foreignGroups(
  rows: ForeignRow[],
  query: string,
  workspaces: WorkspaceRecord[],
  lang = "en",
) {
  const needle = query.trim().toLowerCase();
  const groups = new Map<string, { key: string; title: string; rows: ForeignRow[] }>();
  const names = new Map(
    workspaces.map((ws) => [normalizePath(ws.path), workspaceTitle(ws.name, lang)]),
  );
  for (const row of [...rows].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const key = row.cwd ? `cwd:${normalizePath(row.cwd)}` : "unknown";
    const title = names.get(normalizePath(row.cwd)) || workspacePathLabel(row.cwd, [], lang, true);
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

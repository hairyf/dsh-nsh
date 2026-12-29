import type { SessionFolder, SessionSummary, WorkspaceRecord } from "../../../shared/domain-types";
import { isModeWorkspace } from "../../../../plugins/registry/catalog";
import { workspaceLabel } from "../../../shared/ssh-workspace";

export type Status = "all" | "running" | "pending" | "unread";
export type Translate = (zh: string, en: string) => string;

export interface TreeOptions {
  archived: boolean;
  manual: boolean;
  hideOtherWorkspaces?: boolean;
  hideDefaultWorkspace?: boolean;
  pinned: string[];
  unpinned?: string[];
  order: string[];
}

export interface Group {
  id: string;
  name: string;
  workspace?: WorkspaceRecord;
  folder?: SessionFolder;
  sessions: SessionSummary[];
  pinned: boolean;
}

export type TreeRow =
  | { key: string; kind: "group"; group: Group; open: boolean }
  | { key: string; kind: "session"; session: SessionSummary; nested: boolean }
  | { key: string; kind: "more"; remaining: number }
  | { key: string; kind: "empty" };

export const recentKey = "recent";
export const recentLimit = 5;

export function displayPath(path: string) {
  // Win32's directory enumeration can return an extended-length path.
  return path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}

export function pathKey(path: string) {
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(path)) {
    return displayPath(path).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  }
  return path.replace(/\/+$/, "") || "/";
}

export function ageLabel(updated: number, now: number, t: Translate) {
  if (!updated) return "";
  const minutes = Math.floor((now - (updated < 1e12 ? updated * 1000 : updated)) / 60000);
  if (minutes < 1) return t("刚刚", "now");
  if (minutes < 60) return `${minutes}${t("分钟", "m")}`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}${t("小时", "h")}`;
  return `${Math.floor(minutes / 1440)}${t("天", "d")}`;
}

export function pending(session: SessionSummary) {
  return session.state === "waiting-approval" || session.state === "waiting-question";
}

export function runningSession(session: SessionSummary) {
  return !session.archived && session.state === "running";
}

function activeSession(session: SessionSummary) {
  return runningSession(session) || (!session.archived && pending(session));
}

function pinRank(session: SessionSummary) {
  return activeSession(session) ? 0 : session.pinned && !session.archived ? 1 : 2;
}

export function visibleSessions(sessions: SessionSummary[], status: Status, archived: boolean) {
  return sessions.filter((s) => {
    if (s.archived && !archived) return false;
    if (status === "running") return runningSession(s);
    if (status === "pending") return pending(s);
    if (status === "unread") return s.unread;
    return true;
  }).sort((a, b) => Number(activeSession(b)) - Number(activeSession(a)) ||
    b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

export function recentSessions(
  sessions: SessionSummary[], workspaces: WorkspaceRecord[], current: string | null,
  modeSessions: readonly ReadonlySet<string>[],
) {
  const paths = new Map(workspaces.map(ws => [ws.id, pathKey(ws.path)]));
  return sessions.filter(session => {
    if (session.archived || session.parentSessionId) return false;
    // A first prompt can already be in flight when the Host still reports a blank row.
    if (session.projectionValues?.blank === true && session.id !== current && !activeSession(session)) return false;
    if (modeSessions.some(ids => ids.has(session.id))) return false;
    const path = (session.workspaceId && paths.get(session.workspaceId)) || (session.cwd && pathKey(session.cwd));
    return !path || !isModeWorkspace(path);
  });
}

export function toggleGroupPin(options: TreeOptions, group: Group) {
  const pinned = options.pinned.filter(id => id !== group.id);
  const unpinned = (options.unpinned ?? []).filter(id => id !== group.id);
  if (!group.pinned) pinned.push(group.id);
  else if (group.workspace) unpinned.push(group.id);
  return { pinned, unpinned };
}

export function workspaceGroups(
  sessions: SessionSummary[], workspaces: WorkspaceRecord[], folders: SessionFolder[], options: TreeOptions,
  defaultTitle = "默认工作区", defaultPins?: ReadonlySet<string>,
) {
  const groups = new Map<string, Group>();
  const paths = new Map<string, Group>();
  const assigned = new Map<string, Group>();
  for (const ws of [...workspaces].sort((a, b) => a.order - b.order)) {
    // DSH identifies the automatic title by exact name, not the directory or workspace ID.
    const automatic = ws.name === "default-workspace";
    const name = automatic ? defaultTitle : workspaceLabel(ws);
    const initialPin = automatic || defaultPins?.has(ws.name);
    const pinned = options.pinned.includes(ws.id) || (!!initialPin && !options.unpinned?.includes(ws.id));
    const group: Group = { id: ws.id, name, workspace: ws, sessions: [], pinned };
    groups.set(ws.id, group);
    if (!ws.execHostId) paths.set(pathKey(ws.path), group);
  }
  for (const f of folders) {
    const group: Group = { id: f.id, name: f.name, folder: f, sessions: [], pinned: options.pinned.includes(f.id) };
    groups.set(f.id, group);
    for (const id of f.sessionIds) assigned.set(id, group);
  }
  for (const s of sessions) {
    const project = (s.workspaceId ? groups.get(s.workspaceId) : undefined) ?? (s.cwd ? paths.get(pathKey(s.cwd)) : undefined);
    project?.sessions.push(s);
    const folder = (s.folderId ? groups.get(s.folderId) : undefined) ?? assigned.get(s.id);
    folder?.sessions.push(s);
  }
  const order = new Map(options.order.map((id, i) => [id, i]));
  const latest = (group: Group) => group.sessions.reduce((last, s) => Math.max(last, s.updatedAt), 0);
  const updated = new Map([...groups.values()].map((g) => [g.id, latest(g)]));
  return [...groups.values()].sort((a, b) => Number(b.pinned) - Number(a.pinned) || (options.manual
    ? (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size)
    : updated.get(b.id)! - updated.get(a.id)!));
}

export function treeRows(
  recent: Group, groups: Group[], open: Record<string, boolean>, expanded: boolean, query: string, filtered: boolean,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const add = (group: Group, session: SessionSummary) => rows.push({
    kind: "session", key: `${group.id}:${session.id}`, session, nested: group !== recent,
  });
  if (query) {
    const needle = query.toLowerCase();
    const matching = new Set<string>();
    for (const group of groups) {
      if (group.workspace && (group.name.toLowerCase().includes(needle) || group.workspace.name.toLowerCase().includes(needle))) {
        for (const s of group.sessions) matching.add(s.id);
      }
    }
    for (const s of recent.sessions) {
      if (matching.has(s.id) || s.title.toLowerCase().includes(needle) || s.preview.toLowerCase().includes(needle)) add(recent, s);
    }
    return rows;
  }
  for (const group of [recent, ...groups]) {
    if (filtered && group !== recent && !group.sessions.length) continue;
    const show = open[group.id] ?? group === recent;
    rows.push({ kind: "group", key: group.id, group, open: show });
    if (!show) continue;
    if (!group.sessions.length) rows.push({ kind: "empty", key: `empty:${group.id}` });
    const limit = group === recent && !expanded ? recentLimit : group.sessions.length;
    // Pins reorder the visible window without displacing active or more recent sessions.
    const visible = group.sessions.slice(0, limit).sort((a, b) => pinRank(a) - pinRank(b));
    for (const s of visible) add(group, s);
    if (group === recent && group.sessions.length > recentLimit) {
      rows.push({ kind: "more", key: "more", remaining: group.sessions.length - recentLimit });
    }
  }
  return rows;
}

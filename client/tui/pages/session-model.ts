import type { SessionSummary, SessionTreeNode, TranscriptItem, TranscriptState, WorkspaceRecord } from "../../shared/domain-types";
import { workspacePathLabel, workspaceTitle } from "../utils/labels.ts";

export const normalizePath = (path: string | null) => (path ?? "").replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();

export interface RailEntry {
  id: string;
  title: string;
  path: string;
  branch: string;
  registered: boolean;
  sessions: SessionSummary[];
}

// The registry is not the history. Removing a workspace must leave every
// session resumable, including sessions recorded without a directory.
export function workspaceRail(
  workspaces: WorkspaceRecord[],
  sessions: SessionSummary[],
  showArchived = false,
  lang = "en",
): RailEntry[] {
  const byPath = new Map<string, RailEntry>();
  for (const ws of [...workspaces].sort((a, b) => a.order - b.order)) {
    byPath.set(normalizePath(ws.path), {
      id: ws.id,
      title: workspaceTitle(ws.name, lang),
      path: ws.path,
      branch: ws.gitBranch ?? "",
      registered: true,
      sessions: [],
    });
  }
  for (const s of sessions.filter(s => !s.archived || (showArchived && s.backend === "dsh")).sort((a, b) => Number(a.archived === true) - Number(b.archived === true)
    || Number(b.pinned) - Number(a.pinned)
    || Number(b.state === "running") - Number(a.state === "running") || b.updatedAt - a.updatedAt)) {
    const key = normalizePath(s.cwd);
    let entry = byPath.get(key);
    if (!entry) {
      const path = s.cwd ?? "";
      const title = workspacePathLabel(path, [], lang, true);
      entry = { id: `rail:unregistered:${key}`, path, title, branch: "", registered: false, sessions: [] };
      byPath.set(key, entry);
    }
    entry.sessions.push(s);
  }
  return [...byPath.values()];
}

export function windowOf<T>(items: T[], cursor: number, limit: number) {
  const size = Math.max(1, limit);
  const start = Math.max(0, Math.min(items.length - size, cursor - Math.floor(size / 2)));
  return items.slice(start, start + size);
}

export function treeRows(nodes: SessionTreeNode[]) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const children = new Map<string, SessionTreeNode[]>();
  for (const node of nodes) {
    const parent = node.parentId && byId.has(node.parentId) ? node.parentId : "";
    const group = children.get(parent) ?? [];
    group.push(node);
    children.set(parent, group);
  }
  const seen = new Set<string>();
  const result: { id: string; node: SessionTreeNode; prefix: string }[] = [];
  function visit(node: SessionTreeNode, indent: string, edge: string) {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    result.push({ id: node.id, node, prefix: indent + edge });
    const nest = indent + (edge === "├─ " ? "│  " : edge ? "   " : "");
    const group = children.get(node.id) ?? [];
    group.forEach((next, i) => visit(next, nest, i === group.length - 1 ? "└─ " : "├─ "));
  }
  for (const root of children.get("") ?? []) visit(root, "", "");
  for (const node of nodes) if (!seen.has(node.id)) visit(node, "", "");
  return result;
}

export const treeFilters = ["default", "no-tools", "user-only", "all"] as const;
export type TreeFilter = typeof treeFilters[number];
export interface SessionEntry {
  key: string;
  node: SessionTreeNode;
  prefix: string;
  item?: TranscriptItem;
  canFork?: boolean;
}

// sessions/tree only describes parent sessions. We have actual event anchors
// for the followed transcript, not invented fork positions in unloaded logs.
export function sessionEntries(nodes: SessionTreeNode[], activeId: string | null,
  transcript: Pick<TranscriptState, "sessionId" | "backend" | "items">): SessionEntry[] {
  const entries: SessionEntry[] = [];
  for (const { id, node, prefix } of treeRows(nodes)) {
    entries.push({ key: `session:${id}`, node, prefix });
    if (id !== activeId || id !== transcript.sessionId) continue;
    const seen = new Set<number>();
    for (const item of transcript.items) {
      const seq = item.seq;
      const anchored = Number.isSafeInteger(seq) && seq >= 0 && !seen.has(seq);
      seen.add(seq);
      const canFork = transcript.backend === "dsh" && item.role === "assistant" && !item.streaming && anchored
        && item.forkAtSeq != null && Number.isSafeInteger(item.forkAtSeq) && item.forkAtSeq >= 0;
      entries.push({ key: JSON.stringify([id, seq, item.id]), node, prefix: "  │ ", item, canFork });
    }
  }
  return entries;
}

export function filterEntries(entries: SessionEntry[], filter: TreeFilter, query: string) {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return entries.filter(({ item, node }) => {
    if (filter === "user-only" && item?.role !== "user") return false;
    if (item && filter !== "all" && (item.role === "system" || item.role === "developer")) return false;
    if (item && filter === "no-tools" && (item.role === "tool" || (item.tools.length && !item.text.trim()))) return false;
    if (!tokens.length) return true;
    const haystack = [node.title, node.id, item?.role, item && `#${item.seq}`, item && `T${item.turn}`,
      item?.text, item?.tools.map(tool => tool.name).join(" ")].join(" ").toLowerCase();
    return tokens.every(token => /^#\d+$/.test(token) ? item?.seq === Number(token.slice(1))
      : /^t\d+$/.test(token) ? item?.turn === Number(token.slice(1)) : haystack.includes(token));
  });
}

export function previewColumns(columns: number) {
  return columns >= 100 ? Math.min(52, Math.floor(columns * .38)) : 0;
}

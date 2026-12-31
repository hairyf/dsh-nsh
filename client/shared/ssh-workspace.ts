import type { WorkspaceRecord } from "./domain-types";
import type { DshStore } from "./app-store";

// Session membership can arrive before the transcript's working directory.
export function workspacePath(
  store: Pick<DshStore, "activeSessionId" | "sessions" | "workspaces" | "transcript">,
) {
  const id = store.activeSessionId();
  const session = id ? store.sessions().find((row) => row.id === id) : undefined;
  const ws =
    session?.workspaceId && store.workspaces().find((item) => item.id === session.workspaceId);
  if (ws && isSshPath(ws.path)) return ws.path;
  if (isSshPath(session?.cwd)) return session?.cwd;
  return store.transcript().cwd;
}

// DSH uses a local index directory for session membership. Neither the
// directory nor the workspace title alone is a remote execution target.
export function sshKey(path?: string | null) {
  return path
    ?.replaceAll("\\", "/")
    .match(/\/dsh-nsh\/ssh-projects\/([a-f0-9]{64})\/?$/i)?.[1]
    .toLowerCase();
}

export function isSshPath(path?: string | null) {
  return !!sshKey(path);
}

// Keep the original DSH title intact for sync and for distinguishing
// identically named folders on different servers, even when disconnected.
export function sshLocation(ws: WorkspaceRecord) {
  if (!isSshPath(ws.path)) return;
  const prefix = /^(?:SSH|Docker|WSL) · /.exec(ws.name);
  if (!prefix) return;
  const split = ws.name.indexOf(" · /", prefix[0].length);
  if (split < 0) return;
  return { host: ws.name.slice(prefix[0].length, split), root: ws.name.slice(split + 3) };
}

export function workspaceLabel(ws: WorkspaceRecord, defaultTitle = "Default workspace") {
  if (ws.name === "default-workspace") return defaultTitle;
  const location = sshLocation(ws);
  return location ? location.root.split("/").filter(Boolean).pop() || location.host : ws.name;
}

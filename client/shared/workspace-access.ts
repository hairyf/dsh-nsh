import { isSshPath } from "./ssh-workspace";
import type { DshStore } from "./app-store";

export function displayPath(target: string): string {
  return target.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}

/** Lexical UI boundary. Providers must still enforce access (including symlinks) on the host. */
export function relative(root: string, absolute: string): string | null {
  const path = (value: string) => displayPath(value).replace(/\\/g, "/");
  const base = path(root),
    target = path(absolute);
  const windows = /^[a-z]:\//i.test(base) || base.startsWith("//");
  if (!windows && (!base.startsWith("/") || target.startsWith("//"))) return null;
  if ([base, target].some((p) => p.includes("\0") || /(?:^|\/)\.{1,2}(?:\/|$)/.test(p)))
    return null;
  const clean = (p: string) => p.replace(/\/+$/, "");
  const key = (p: string) => (windows ? clean(p).toLowerCase() : clean(p));
  if (key(target) === key(base)) return "";
  if (!key(target).startsWith(key(base) + "/")) return null;
  const result = clean(target).slice(clean(base).length + 1);
  return !result ||
    result.startsWith("/") ||
    result.includes("//") ||
    (windows && result.includes(":"))
    ? null
    : result;
}

export function isLocalPickerDevice(store: {
  deviceScope?: () => string;
  pairedComputers?: () => readonly { connected?: boolean }[];
}) {
  return (
    store.deviceScope?.().startsWith('["local",') === true &&
    !store.pairedComputers?.().some((c) => c.connected)
  );
}

export function localWorkspace(store: DshStore, cwd: string) {
  if (!isLocalPickerDevice(store) || !store.workspaces || !store.sessions || !store.activeSessionId) return false;
  const session = store.activeSessionId();
  const workspace = session ? store.sessions().find(s => s.id === session)?.workspaceId : undefined;
  const path = cwd || store.workspaces()[0]?.path || "";
  return (
    !isSshPath(path) &&
    !store
      .workspaces()
      .some(
        (w) =>
          (w.execHostId || isSshPath(w.path)) &&
          (w.id === workspace || relative(w.path, path) !== null),
      )
  );
}

export function registeredLocalWorkspace(store: DshStore, cwd: string) {
  return !!cwd && store.runtime().connected && localWorkspace(store, cwd) &&
    store.workspaces().some(workspace => !workspace.execHostId &&
      [workspace.path, ...workspace.directories ?? []].some(path => relative(path, cwd) === ""));
}

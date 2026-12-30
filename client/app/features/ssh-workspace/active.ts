import { signal } from "nsh";
import type { Remote } from "./rpc";
import { releaseTerminals } from "./terminal-session";
import { isSshPath, sshKey, workspacePath } from "../../../shared/ssh-workspace";
export { isSshPath, workspacePath };

// Resolves an explicit project identity. Never route a delayed file request
// to whichever host happens to be in front when the reply arrives.
const connections = new Map<string, Remote>();
const revision = signal(0);

export function activeRemote(cwd?: string | null) {
  revision();
  const remote = connections.get(sshKey(cwd) ?? "");
  return remote?.closed() ? undefined : remote;
}

export function workspaceOfflineReason(store: Parameters<typeof workspacePath>[0]) {
  const path = workspacePath(store);
  if (!isSshPath(path)) return;
  const remote = activeRemote(path);
  if (!remote) return "disconnected";
  if (remote.latency() === "reconnecting") return "reconnecting";
}

export function disconnectedWorkspace(store: Parameters<typeof workspacePath>[0]) {
  return !!workspaceOfflineReason(store);
}

export function trackRemote(remote: Remote) {
  const id = sshKey(remote.workspace?.path);
  if (!id) throw new Error("ssh/invalid-workspace");
  connections.set(id, remote);
  revision.update((n) => n + 1);
  return () => {
    if (connections.get(id) === remote) {
      connections.delete(id);
      revision.update((n) => n + 1);
    }
    releaseTerminals(remote);
  };
}

import { signal, Storage } from "nsh";
import { monitorLatency, type SshLatency, type SshStatus } from "./latency";
import type { DshStore } from "../../../shared/app-store";
import type { RemoteHost } from "../../../shared/domain-types";
import type { WorkspaceRecord } from "../../../shared/contracts/models";

export interface RemoteEntry {
  name: string;
  path: string;
  kind: "dir" | "file" | "link" | "other";
  size: number;
}
export interface RemoteInfo {
  workspace?: WorkspaceRecord;
  id: string;
  root: string;
  home: string;
  user: string;
  hostname: string;
  hostName: string;
  hostId: string;
  endpoint: string;
}
export interface GitChange {
  path: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
  discardable: boolean;
  indexStatus?: string;
  worktreeStatus?: string;
  unsupported?: boolean;
}
export interface GitPushTarget {
  remote: string;
  branch: string;
}
interface GitStatus {
  branch: string;
  changes: GitChange[];
  isRepo: boolean;
  truncated: boolean;
  writable?: boolean;
  fingerprint?: string;
  head?: string;
  push?: GitPushTarget | null;
}
export interface SearchMatch {
  path: string;
  line: number;
  text: string;
}
type Empty = Record<string, never>;
type Path = { path: string };
type Term = { id: string };
type Size = { cols: number; rows: number };
export interface Operations {
  status: [Empty, SshStatus];
  forward: [{ port: number; family?: 4 | 6 }, { id: string; localPort: number }];
  unforward: [{ id: string }, Empty];
  upload: [Path & { local: string }, { bytes: number }];
  download: [Path & { local: string }, { bytes: number }];
  list: [Path, { entries: RemoteEntry[]; truncated: boolean }];
  read: [Path & { versionOnly?: boolean }, { text: string; version: string }];
  write: [Path & { text: string; version: string | null }, { version: string }];
  mkdir: [Path, Empty];
  rename: [Path & { to: string }, Empty];
  delete: [Path & { version?: string }, Empty];
  git: [Empty, GitStatus];
  gitStage: [Path & { stage: boolean; expected: string }, Empty];
  gitDiscard: [Path & { expected: string; confirmed: true }, Empty];
  gitCommit: [{ message: string; expected: string }, { hash: string }];
  gitPush: [{ target: GitPushTarget; expected: string }, Empty];
  diff: [
    Path & { scope?: "all" | "staged" | "unstaged" },
    { text: string; truncated: boolean; split?: number },
  ];
  search: [{ query: string }, { matches: SearchMatch[]; truncated: boolean }];
  findFiles: [{ query: string }, { paths: string[] }];
  termOpen: [Size, Term];
  termRead: [Term, { data: string; running: boolean; exitCode: number | null }];
  termWrite: [Term & { data: string }, Empty];
  termResize: [Term & Size, Empty];
  termClose: [Term, Empty];
}
export interface Remote extends RemoteInfo {
  closed(): boolean;
  latency(): SshLatency;
  problem(): string;
  call<K extends keyof Operations>(op: K, params: Operations[K][0]): Promise<Operations[K][1]>;
  close(): Promise<void>;
}

export function endpointOf(host: RemoteHost) {
  return JSON.stringify([host.username || "", host.address, host.port]);
}

export type AuthMethod = "key" | "password";
export function invalidPassword(value: string) {
  return (
    /[\0\r\n]/.test(value) || (value.length > 255 && new TextEncoder().encode(value).length > 1023)
  );
}

export function folderError(path: string, t: (zh: string, en: string) => string) {
  if (path.split("/").includes(".."))
    return t(
      "请填写完整的目录路径，去掉路径中的 ..。",
      "Enter the full folder path without .. segments.",
    );
  if (/\p{Cc}/u.test(path))
    return t(
      "请移除路径中的换行符或控制字符。",
      "Remove line breaks or control characters from the path.",
    );
  if (path.length > 1024 && new TextEncoder().encode(path).length > 4096)
    return t("路径过长，请选择其他目录。", "The path is too long. Choose another folder.");
  return /^(~($|\/)|\/)/.test(path)
    ? ""
    : t(
        "请填写以 / 或 ~/ 开头的路径，或用 ~ 打开主目录。",
        "Start with / or ~/, or use ~ for your home folder.",
      );
}
// Only remember which endpoints should prompt for a password. Do not add
// credentials to the host record, endpoint identity or path history.
const authKey = (host: RemoteHost) => "ssh.passwordPrompt." + host.id;
export async function preferredAuth(host: RemoteHost): Promise<AuthMethod> {
  const endpoint = await Storage.getItem(authKey(host)).catch(() => null);
  return endpoint === endpointOf(host) ? "password" : "key";
}
export function rememberAuth(host: RemoteHost, method: AuthMethod) {
  void Storage.setItem(authKey(host), method === "password" ? endpointOf(host) : "").catch(
    () => {},
  );
}

// These are fixed responses from the local OpenSSH verifier. A short password
// can coincidentally occur in the fingerprint or its algorithm name.
export function hostChallenge(message: string) {
  return /^ssh\/unknown-host: ([A-Z0-9-]{1,48}) (SHA256:[a-zA-Z0-9+/]{43})$/.exec(message);
}

export async function connectRemote(
  store: DshStore,
  host: RemoteHost,
  path: string,
  browseOnly = false,
  password?: string,
  trustedFingerprint?: string,
): Promise<Remote> {
  const info = await store
    .requestAsync<RemoteInfo>("sshWorkspace/open", {
      hostId: host.id,
      endpoint: endpointOf(host),
      path,
      browseOnly,
      ...(trustedFingerprint ? { trustedFingerprint } : {}),
      ...(password === undefined ? {} : { password }),
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (
        password &&
        message.includes(password) &&
        !hostChallenge(message) &&
        !/^ssh\/host-key-(changed|unavailable)$/.test(message)
      ) {
        throw new Error("ssh/authentication-failed");
      }
      throw error;
    });
  return createRemote(store, info);
}

function createRemote(store: DshStore, info: RemoteInfo): Remote {
  const closed = signal(false);
  const problem = signal("");
  const connectionId = info.id;
  const latency = signal<SshLatency>("measuring");
  let stopHealth: () => void = () => {};
  const remote: Remote = {
    ...info,
    closed,
    latency,
    problem,
    async call<K extends keyof Operations>(
      op: K,
      params: Operations[K][0],
    ): Promise<Operations[K][1]> {
      if (closed()) throw new Error(problem() || "ssh/disconnected: SSH");
      try {
        return await store.requestAsync<Operations[K][1]>("sshWorkspace/" + op, {
          ...params,
          connectionId,
        });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (/^ssh\/(disconnected|timeout):/.test(message)) {
          stopHealth();
          problem.set(message);
          closed.set(true);
        }
        throw e;
      }
    },
    async close() {
      if (closed()) return;
      stopHealth();
      closed.set(true);
      await store.requestAsync("sshWorkspace/close", { connectionId });
    },
  };
  // One sampler per open project. Folder pickers never appear in the sidebar.
  if (info.workspace) stopHealth = monitorLatency(() => remote.call("status", {}), latency.set);
  return remote;
}

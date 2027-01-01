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
  tmux?: boolean;
  recoverable?: boolean;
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
export interface TransferStatus {
  id: string;
  state: "running" | "conflict" | "cancelled" | "failed" | "done";
  done: number;
  total: number;
  version?: string;
  error?: string;
  destination?: string;
}
export type TransferDirection = "upload" | "download";
export interface Operations {
  transferStart: [
    { direction: TransferDirection; localPath: string; remotePath: string; version?: string },
    TransferStatus,
  ];
  transferStatus: [Term, TransferStatus];
  transferCancel: [Term, TransferStatus];
  listeners: [Empty, { ports: number[] }];
  status: [Empty, SshStatus];
  list: [Path, { entries: RemoteEntry[]; truncated: boolean }];
  read: [Path, { text: string; version: string }];
  write: [Path & { text: string; version: string | null }, { version: string }];
  mkdir: [Path, Empty];
  rename: [Path & { to: string }, Empty];
  delete: [Path & { version?: string }, Empty];
  git: [
    Empty,
    { branch: string; changes: GitChange[]; isRepo: boolean; truncated: boolean; scoped?: boolean },
  ];
  diff: [
    Path & { scope?: "all" | "staged" | "unstaged" },
    { text: string; truncated: boolean; stagedLength?: number },
  ];
  search: [{ query: string }, { matches: SearchMatch[]; truncated: boolean }];
  findFiles: [{ query: string }, { paths: string[] }];
  termList: [Empty, { sessions: string[] }];
  termOpen: [Size & { tmux?: string }, Term & { tmux?: string }];
  termRead: [Term, { data: string; running: boolean; exitCode: number | null }];
  termWrite: [Term & { data: string }, Empty];
  termResize: [Term & Size, Empty];
  termClose: [Term, Empty];
}
export interface Remote extends RemoteInfo {
  readonly recovery?: Promise<void>;
  transfer?: (direction: TransferDirection, path: string) => void;
  filesUpdated?: () => void;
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

let openingSequence = 0;

export function openingRequest(store: DshStore) {
  const requestId = Date.now().toString(36) + "-" + ++openingSequence;
  return {
    requestId,
    cancel: () => store.requestAsync("sshWorkspace/cancelOpen", { requestId }).catch(() => {}),
  };
}

export async function connectRemote(
  store: DshStore,
  host: RemoteHost,
  path: string,
  browseOnly = false,
  password?: string,
  requestId?: string,
): Promise<Remote> {
  const info = await store
    .requestAsync<RemoteInfo>("sshWorkspace/open", {
      hostId: host.id,
      endpoint: endpointOf(host),
      path,
      browseOnly,
      requestId,
      ...(host.id === "draft" && browseOnly ? { draftHost: host } : {}),
      ...(password === undefined ? {} : { password }),
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (password && message.includes(password)) throw new Error("ssh/authentication-failed");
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
  let releasing: Promise<void> | undefined;
  let generation = 0;
  let recovery: Promise<void> | undefined;
  function measure() {
    stopHealth = monitorLatency(() => remote.call("status", {}), latency.set);
  }
  // Rebuild only the failed transport. Never repeat the operation that noticed
  // the failure: a write can have succeeded before its reply was lost.
  async function recover() {
    generation++;
    stopHealth();
    latency.set("reconnecting");
    try {
      await store.requestAsync("sshWorkspace/recover", { connectionId });
    } catch (error) {
      if (!closed()) {
        problem.set(error instanceof Error ? error.message : String(error));
        await remote.close().catch(() => {});
      }
      return;
    }
    if (closed()) return;
    recovery = undefined;
    measure();
    remote.filesUpdated?.();
  }
  const remote: Remote = {
    ...info,
    get recovery() {
      return recovery;
    },
    closed,
    latency,
    problem,
    async call<K extends keyof Operations>(
      op: K,
      params: Operations[K][0],
    ): Promise<Operations[K][1]> {
      if (closed()) throw new Error(problem() || "ssh/disconnected: SSH");
      // Existing PTYs have independent transports. Keep draining their output
      // and allow cancelling a transfer during a file-channel outage.
      if (
        recovery &&
        ![
          "termRead",
          "termResize",
          "termWrite",
          "termClose",
          "transferStatus",
          "transferCancel",
        ].includes(op)
      )
        throw new Error("ssh/reconnecting");
      const issued = generation;
      try {
        return await store.requestAsync<Operations[K][1]>("sshWorkspace/" + op, {
          ...params,
          connectionId,
        });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (
          !closed() &&
          issued === generation &&
          !recovery &&
          /^ssh\/(disconnected|timeout|network-error)(?:$|:)/.test(message)
        ) {
          if (info.workspace && info.recoverable) {
            recovery = recover();
            throw new Error("ssh/reconnecting");
          }
          problem.set(message);
          await remote.close().catch(() => {});
        }
        throw e;
      }
    },
    async close() {
      if (releasing) return releasing;
      stopHealth();
      closed.set(true);
      releasing = store
        .requestAsync<void>("sshWorkspace/close", { connectionId })
        .catch((error) => {
          releasing = undefined;
          throw error;
        });
      return releasing;
    },
  };
  // One sampler per open project. Folder pickers never appear in the sidebar.
  if (info.workspace) measure();
  return remote;
}

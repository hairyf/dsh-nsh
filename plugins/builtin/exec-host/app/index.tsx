import { batch, cleanup, keymap, platform, signal, Storage } from "nsh";
import { modalOpen } from "../../../../client/components/native/modal-escape";
import type {
  AppPluginAdapter,
  WorkspaceCreatorActions,
  WorkspaceProviderController,
} from "../../../../client/inject/app-types";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RemoteHost } from "../../../../client/shared/domain-types";
import { sshLocation } from "../../../../client/shared/ssh-workspace";
import {
  activeRemote,
  isSshPath,
  trackRemote,
  workspacePath,
} from "../../../../client/app/features/ssh-workspace/active";
import { describeFailure } from "../../../../client/app/features/ssh-workspace/workbench-state";
import {
  connectRemote,
  endpointOf,
  openingRequest,
  preferredAuth,
  rememberAuth,
  type AuthMethod,
  type Remote,
} from "../../../../client/app/features/ssh-workspace/rpc";
import { execHostMeta } from "../meta";
import { listTargets, localKind, type LocalKind } from "./local-targets";
import { Connect, pathKey } from "./connect";
import { HostServices } from "./host-services";
import { TransferDialog, type TransferRequest } from "./transfer";

type Recent = { hostId: string; endpoint: string; root: string };
type Project = { remote: Remote; host: RemoteHost; auth: AuthMethod; untrack: () => void };
type ReconnectGuard = {
  device: string;
  session: string | null;
  cwd?: string | null;
  draft?: number;
};

export function sessionNotice(detail: string | undefined, zh: boolean) {
  if (!detail?.startsWith("ssh/")) return detail;
  switch (detail.split(":", 1)[0]) {
    case "ssh/session-target-mismatch":
    case "ssh/agent-target-mismatch":
      return zh
        ? "会话与工作区不匹配，请在目标项目中新建对话。"
        : "Session and workspace do not match. Start a new chat in the intended project.";
    case "ssh/agent-host-unavailable":
    case "ssh/agent-not-selected":
    case "ssh/disconnected":
      return zh
        ? "请重新连接远程工作区后再试。"
        : "Reconnect to the remote workspace and try again.";
    default:
      return detail;
  }
}

export function createSshWorkspace(
  store: DshStore,
  onNavigate: () => void,
  openCreator: () => void,
): WorkspaceProviderController {
  const projects = new Set<Project>();
  const transfer = signal<TransferRequest | undefined>(undefined);
  const locked = signal(false);
  const busy = signal(false);
  const problem = signal("");
  const initial = signal<{ host?: RemoteHost; path?: string; auth?: AuthMethod }>({});
  const cwd = () => workspacePath(store);
  const isProject = () => isSshPath(cwd());
  const connected = () => !!activeRemote(cwd());
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  const recentKey = (path: string) => "ssh.recent." + path;
  let disposed = false;
  let pending: ReturnType<typeof openingRequest> | undefined;
  let login: { guard: ReconnectGuard; finish: () => void } | undefined;
  const unbind = store.bindWorkspaceConnection(() => {
    const path = cwd();
    if (!path || !isSshPath(path)) return;
    const remote = activeRemote(path);
    // A live workspace can still be waiting for its file channel and host binding.
    if (remote) {
      return remote.recovery?.then(
        () => !disposed && cwd() === path && activeRemote(path) === remote && !remote.recovery,
      );
    }
    return reconnect(path, store.draftGeneration()).then(
      () => !disposed && cwd() === path && !!activeRemote(path),
    );
  });

  function staleTarget(guard: ReconnectGuard) {
    return (
      disposed ||
      guard.device !== store.deviceScope() ||
      guard.session !== store.activeSessionId() ||
      guard.cwd !== cwd() ||
      (guard.draft !== undefined && guard.draft !== store.draftGeneration())
    );
  }

  function reveal(host?: RemoteHost, path?: string, auth?: AuthMethod) {
    if (disposed || modalOpen() || busy()) return;
    initial.set({ host, path, auth });
    problem.set("");
    openCreator();
  }
  function remove(project: Project) {
    if (transfer()?.remote === project.remote) transfer.set(undefined);
    project.untrack();
    projects.delete(project);
  }
  async function disconnect(remote: unknown) {
    const project = [...projects].find((item) => item.remote === remote);
    if (!project) return;
    remove(project);
    try {
      await project.remote.close();
    } catch (e) {
      if (!disposed) store.showNotice("SSH", String(e), "warning");
    }
  }
  async function connect(
    target: RemoteHost,
    root: string,
    password?: string,
    guard?: ReconnectGuard,
    creation?: { close: () => void; project?: { name: string; created: (path: string) => void } },
  ) {
    if (disposed || busy()) return;
    const startDevice = store.deviceScope();
    const stale = () =>
      guard ? staleTarget(guard) : disposed || store.deviceScope() !== startDevice;
    if (stale()) return;
    busy.set(true);
    problem.set("");
    const auth = password === undefined ? "key" : "password";
    initial.set({ host: target, path: root, auth });
    try {
      const project = creation?.project;
      if (project) {
        pending = openingRequest(store);
        const home = await connectRemote(store, target, "~", true, password, pending.requestId);
        pending = undefined;
        try {
          for (const path of ["DSH", "DSH/Projects"]) {
            if (stale()) return;
            try {
              await home.call("mkdir", { path });
            } catch (e) {
              if (!(e instanceof Error && e.message.startsWith("already-exists:"))) throw e;
            }
          }
          if (stale()) return;
          const path = "DSH/Projects/" + project.name;
          await home.call("mkdir", { path });
          if (stale()) return;
          root = home.root.replace(/\/$/, "") + "/" + path;
          project.created(root);
        } finally {
          await home.close();
        }
        if (stale()) return;
      }
      let item = [...projects].find((p) => {
        if (p.host.id !== target.id || p.remote.endpoint !== endpointOf(target)) return false;
        const path = root.replace(/^~(?=\/|$)/, () => p.remote.home);
        return (
          p.remote.root ===
          "/" +
            path
              .split("/")
              .filter((part) => part && part !== ".")
              .join("/")
        );
      });
      if (item?.remote.closed()) {
        remove(item);
        item = undefined;
      }
      if (!item) {
        pending = openingRequest(store);
        const next = await connectRemote(store, target, root, false, password, pending.requestId);
        pending = undefined;
        if (stale()) {
          void next.close().catch(() => {});
          return;
        }
        if (
          !isSshPath(next.workspace?.path) ||
          (guard?.draft !== undefined && next.workspace?.path !== guard.cwd)
        ) {
          await next.close();
          throw new Error("ssh/invalid-workspace");
        }
        if (!localKind(target.id)) next.transfer = (direction, path) => {
          if (!disposed && !next.closed() && !transfer()) transfer.set({remote:next, direction, path});
        };
        item = { remote: next, host: target, auth, untrack: trackRemote(next) };
        projects.add(item);
      } else if (stale()) {
        return;
      }
      const { workspace: ws, endpoint, hostId, root: path } = item.remote;
      if (!ws) throw new Error("ssh/missing-workspace");
      if (guard?.draft !== undefined && ws.path !== guard.cwd)
        throw new Error("ssh/invalid-workspace");
      if (!localKind(target.id)) rememberAuth(target, item.auth);
      const data = JSON.stringify({ hostId, root: path, endpoint });
      void Storage.setItem(pathKey(target), data).catch(() => {});
      void Storage.setItem(recentKey(ws.path), data).catch(() => {});
      batch(() => {
        creation?.close();
        const switching = cwd() !== ws.path;
        if (switching) store.newDraft(ws.path, ws.id);
        store.workspaces.update((rows) =>
          [...rows.filter((row) => row.id !== ws.id), ws].sort((a, b) => a.order - b.order),
        );
        if (switching) onNavigate();
      });
    } catch (e) {
      if (!stale()) {
        problem.set(e instanceof Error ? e.message : String(e));
        if (!creation && guard?.draft !== undefined) {
          const detail = describeFailure(e, t);
          store.showNotice(
            target.name,
            sessionNotice(detail, store.settings().lang === "zh-CN") ?? detail,
            "error",
          );
        } else if (!creation && localKind(target.id))
          store.showNotice(target.name, problem(), "error");
        else if (!creation) openCreator();
      }
    } finally {
      pending = undefined;
      if (!disposed) busy.set(false);
    }
  }

  async function reconnect(path = cwd(), draft?: number) {
    if (disposed || !path || busy() || modalOpen()) return;
    const origin: ReconnectGuard = {
      device: store.deviceScope(),
      session: store.activeSessionId(),
      cwd: cwd(),
      draft,
    };
    const obsolete = () => staleTarget(origin) || busy() || modalOpen();
    const prompt = (host: RemoteHost | undefined, root: string, auth?: AuthMethod) => {
      if (draft === undefined) return reveal(host, root, auth);
      if (!store.engineReady()) return;
      return new Promise<void>((finish) => {
        login = { guard: origin, finish };
        reveal(host, root, auth);
      });
    };
    const saved = await Storage.getItem(recentKey(path))
      .then((raw) => (raw ? (JSON.parse(raw) as Recent) : null))
      .catch(() => null);
    if (obsolete()) return;
    if (saved && typeof saved.hostId === "string" && typeof saved.root === "string") {
      const kind = localKind(saved.hostId);
      if (kind) {
        try {
          const rows = await listTargets(store, kind);
          if (obsolete()) return;
          const row = rows.find(item => item.host.id === saved.hostId && endpointOf(item.host) === saved.endpoint);
          if (!row?.running) throw Error(t("目标不可用，请检查后重试。", "Target unavailable. Check it and retry."));
          return connect(row.host, saved.root, undefined, origin);
        } catch (error) {
          if (!obsolete()) store.showNotice(kind === "docker" ? "Docker" : "WSL", String(error), "error");
          return;
        }
      }
      const alias = saved.hostId.startsWith("config:") && saved.hostId.slice(7);
      const host = alias
        ? {
            id: saved.hostId,
            kind: "ssh",
            name: alias,
            address: alias,
            port: 22,
            username: null,
            fingerprint: null,
            relayUrl: null,
            hasDsh: false,
            connected: false,
            latencyMs: null,
          }
        : store.remoteHosts().find((h) => h.id === saved.hostId);
      if (host && endpointOf(host) === saved.endpoint) {
        const auth = await preferredAuth(host);
        if (obsolete()) return;
        if (auth === "password") return prompt(host, saved.root, auth);
        return connect(host, saved.root, undefined, origin);
      }
    }
    const ws = store.workspaces().find((row) => row.path === path);
    const location = ws && sshLocation(ws);
    // A synced label is not a host identity. Require an explicit choice
    // if this machine has no matching endpoint for the saved workspace.
    return prompt(undefined, location?.root ?? "~");
  }
  async function initInstructions(content: string) {
    const remote = activeRemote(cwd());
    if (!remote)
      return store.showNotice(
        "/init",
        t("请先重新连接工作区。", "Reconnect to the workspace first."),
        "warning",
      );
    try {
      // A null version creates a new file without replacing an existing one.
      await remote.call("write", { path: "AGENTS.md", text: content, version: null });
      if (!disposed && remote === activeRemote(cwd()))
        store.showNotice("/init", t("已创建 AGENTS.md", "Created AGENTS.md"));
    } catch (e) {
      if (disposed || remote !== activeRemote(cwd())) return;
      if (e instanceof Error && /^(conflict|already-exists):/.test(e.message))
        store.showNotice("/init", t("工作区已存在 AGENTS.md", "AGENTS.md already exists"));
      else store.showNotice("/init", describeFailure(e, t), "error");
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    unbind();
    login?.finish();
    login = undefined;
    void pending?.cancel();
    transfer.set(undefined);
    busy.set(false);
    for (const p of projects) {
      p.untrack();
      void p.remote.close().catch(() => {});
    }
    projects.clear();
  }
  function Creator(p: WorkspaceCreatorActions & { local?: LocalKind; lockTarget?: (locked: boolean) => void }) {
    cleanup(() => {
      login?.finish();
      login = undefined;
      initial.set({});
      problem.set("");
    });
    return (
      <Connect
        store={store}
        host={initial().host}
        path={initial().path}
        auth={initial().auth}
        busy={busy()}
        problem={problem()}
        clearError={() => problem.set("")}
        onConnect={(host, path, password, project) =>
          connect(host, path, password, login?.guard, { close: p.close, project })
        }
        local={p.local}
        lockTarget={p.lockTarget ?? (value => locked.set(value))}
      />
    );
  }
  function source(id: LocalKind) {
    const browsing = signal(false);
    return {
      id,
      label: id === "docker" ? "Docker" : "WSL",
      busy: () => busy() || browsing(),
      Creator: (p: WorkspaceCreatorActions) => <Creator close={p.close} local={id} lockTarget={value => browsing.set(value)} />,
    };
  }
  function Controls() {
    cleanup(keymap.bind({ "mod+shift+o": () => reveal() }, { when: "always" }));
    return <If when={transfer() && !transfer()?.remote.closed()}>
      <TransferDialog store={store} request={transfer()!} dismiss={() => transfer.set(undefined)} />
    </If>;
  }
  return {
    isProject,
    connected,
    busy: () => busy() || locked(),
    reveal: () => reveal(),
    reconnect,
    disconnect,
    initInstructions,
    dispose,
    Creator,
    localSources: [source("docker"), ...(platform.os === "windows" ? [source("wsl")] : [])],
    Controls,
  };
}

export const execHostAppPlugin: AppPluginAdapter = {
  meta: execHostMeta,
  mountPoints: ["app.workspace.provider"],
  workspaceProvider: platform.desktop
    ? {
        create: createSshWorkspace,
        OverviewSection: HostServices,
        sessionNotice,
      }
    : undefined,
};

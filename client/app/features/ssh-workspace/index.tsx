import { batch, cleanup, keymap, signal, Storage } from "nsh";
import { modalOpen } from "../../../components/native/modal-escape";
import type { DshStore } from "../../../shared/app-store";
import type { RemoteHost } from "../../../shared/domain-types";
import { sshLocation } from "../../../shared/ssh-workspace";
import { activeRemote, isSshPath, trackRemote, workspacePath } from "./active";
import { Connect, pathKey } from "./connect";
import { describeFailure } from "./workbench-state";
import {
  connectRemote,
  endpointOf,
  preferredAuth,
  rememberAuth,
  type AuthMethod,
  type Remote,
} from "./rpc";

type Recent = { hostId: string; endpoint: string; root: string };
type Project = { remote: Remote; host: RemoteHost; auth: AuthMethod; untrack: () => void };
export type SshController = ReturnType<typeof createSshWorkspace>;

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

export function createSshWorkspace(store: DshStore, onNavigate: () => void) {
  const projects = new Set<Project>();
  const dialog = signal(false);
  const busy = signal(false);
  const problem = signal("");
  const initial = signal<{ host?: RemoteHost; path?: string; auth?: AuthMethod }>({});
  const cwd = () => workspacePath(store);
  const isProject = () => isSshPath(cwd());
  const connected = () => !!activeRemote(cwd());
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  const recentKey = (path: string) => "ssh.recent." + path;
  let disposed = false;

  function reveal(host?: RemoteHost, path?: string, auth?: AuthMethod) {
    if (modalOpen() || busy()) return;
    initial.set({ host, path, auth });
    problem.set("");
    dialog.set(true);
  }
  function remove(project: Project) {
    project.untrack();
    projects.delete(project);
  }
  async function disconnect(project: Project) {
    remove(project);
    try {
      await project.remote.close();
    } catch (e) {
      if (!disposed) store.showNotice("SSH", String(e), "warning");
    }
  }
  async function connect(target: RemoteHost, root: string, password?: string) {
    if (busy()) return;
    busy.set(true);
    problem.set("");
    const auth = password === undefined ? "key" : "password";
    initial.set({ host: target, path: root, auth });
    try {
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
        const next = await connectRemote(store, target, root, false, password);
        if (disposed) return void next.close().catch(() => {});
        if (!isSshPath(next.workspace?.path)) {
          await next.close();
          throw new Error("ssh/invalid-workspace");
        }
        item = { remote: next, host: target, auth, untrack: trackRemote(next) };
        projects.add(item);
      }
      const { workspace: ws, endpoint, hostId, root: path } = item.remote;
      if (!ws) throw new Error("ssh/missing-workspace");
      rememberAuth(target, item.auth);
      const data = JSON.stringify({ hostId, root: path, endpoint });
      void Storage.setItem(pathKey(target), data).catch(() => {});
      void Storage.setItem(recentKey(ws.path), data).catch(() => {});
      batch(() => {
        dialog.set(false);
        const switching = cwd() !== ws.path;
        if (switching) store.newDraft(ws.path, ws.id);
        store.workspaces.update((rows) =>
          [...rows.filter((row) => row.id !== ws.id), ws].sort((a, b) => a.order - b.order),
        );
        if (switching) onNavigate();
      });
    } catch (e) {
      if (!disposed) {
        problem.set(e instanceof Error ? e.message : String(e));
        dialog.set(true);
      }
    } finally {
      if (!disposed) busy.set(false);
    }
  }

  async function reconnect(path = cwd()) {
    if (!path || busy() || dialog()) return;
    const origin = cwd();
    const obsolete = () => disposed || origin !== cwd() || busy() || dialog();
    const saved = await Storage.getItem(recentKey(path))
      .then((raw) => (raw ? (JSON.parse(raw) as Recent) : null))
      .catch(() => null);
    if (obsolete()) return;
    if (saved && typeof saved.hostId === "string" && typeof saved.root === "string") {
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
        if (auth === "password") return reveal(host, saved.root, auth);
        return connect(host, saved.root);
      }
    }
    const ws = store.workspaces().find((row) => row.path === path);
    const location = ws && sshLocation(ws);
    // A synced label is not a host identity. Require an explicit choice
    // if this machine has no matching endpoint for the saved workspace.
    reveal(undefined, location?.root ?? "~");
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
      if (remote === activeRemote(cwd()))
        store.showNotice("/init", t("已创建 AGENTS.md", "Created AGENTS.md"));
    } catch (e) {
      if (remote !== activeRemote(cwd())) return;
      if (e instanceof Error && /^(conflict|already-exists):/.test(e.message))
        store.showNotice("/init", t("工作区已存在 AGENTS.md", "AGENTS.md already exists"));
      else store.showNotice("/init", describeFailure(e, t), "error");
    }
  }
  cleanup(() => {
    disposed = true;
    for (const p of projects) {
      p.untrack();
      void p.remote.close().catch(() => {});
    }
  });
  return {
    store,
    dialog,
    busy,
    problem,
    initial,
    isProject,
    connected,
    reveal,
    connect,
    reconnect,
    initInstructions,
    disconnect: async (remote: Remote) => {
      const project = [...projects].find((item) => item.remote === remote);
      if (project) await disconnect(project);
    },
  };
}

export function SshControls(p: { ssh: SshController }) {
  const s = p.ssh;
  cleanup(keymap.bind({ "mod+shift+o": () => s.reveal() }, { when: "always" }));
  return (
    <If when={s.dialog()}>
      <Connect
        store={s.store}
        host={s.initial().host}
        path={s.initial().path}
        auth={s.initial().auth}
        busy={s.busy()}
        problem={s.problem()}
        clearError={() => s.problem.set("")}
        onConnect={s.connect}
        onClose={() => s.dialog.set(false)}
      />
    </If>
  );
}

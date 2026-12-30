import { batch, cleanup, keymap, platform, signal, Storage } from "nsh";
import { modalOpen } from "../../../../client/components/native/modal-escape";
import type {
  AppPluginAdapter,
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
  preferredAuth,
  rememberAuth,
  type AuthMethod,
  type Remote,
} from "../../../../client/app/features/ssh-workspace/rpc";
import {
  invalidPreviewPort,
  previewTarget,
  suggestedPreview,
} from "../../../../client/app/features/ssh-workspace/preview";
import { execHostMeta } from "../meta";
import { Connect, pathKey } from "./connect";

type Recent = { hostId: string; endpoint: string; root: string };
type Project = { remote: Remote; host: RemoteHost; auth: AuthMethod; untrack: () => void };
type ReconnectGuard = { device: string; session: string | null; cwd?: string | null };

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
): WorkspaceProviderController {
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
    if (disposed || modalOpen() || busy()) return;
    initial.set({ host, path, auth });
    problem.set("");
    dialog.set(true);
  }
  function remove(project: Project) {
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
  ) {
    if (disposed || busy()) return;
    const startDevice = guard?.device ?? store.deviceScope();
    const stale = () =>
      disposed ||
      store.deviceScope() !== startDevice ||
      (guard !== undefined && (store.activeSessionId() !== guard.session || cwd() !== guard.cwd));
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
        if (stale()) {
          void next.close().catch(() => {});
          return;
        }
        if (!isSshPath(next.workspace?.path)) {
          await next.close();
          throw new Error("ssh/invalid-workspace");
        }
        item = { remote: next, host: target, auth, untrack: trackRemote(next) };
        projects.add(item);
      } else if (stale()) {
        return;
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
      if (!stale()) {
        problem.set(e instanceof Error ? e.message : String(e));
        dialog.set(true);
      }
    } finally {
      if (!disposed) busy.set(false);
    }
  }

  async function reconnect(path = cwd()) {
    if (disposed || !path || busy() || dialog()) return;
    const origin: ReconnectGuard = {
      device: store.deviceScope(),
      session: store.activeSessionId(),
      cwd: cwd(),
    };
    const obsolete = () =>
      disposed ||
      origin.device !== store.deviceScope() ||
      origin.session !== store.activeSessionId() ||
      origin.cwd !== cwd() ||
      busy() ||
      dialog();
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
        return connect(host, saved.root, undefined, origin);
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
    dialog.set(false);
    busy.set(false);
    for (const p of projects) {
      p.untrack();
      void p.remote.close().catch(() => {});
    }
    projects.clear();
  }
  function Controls() {
    cleanup(keymap.bind({ "mod+shift+o": () => reveal() }, { when: "always" }));
    return (
      <If when={dialog()}>
        <Connect
          store={store}
          host={initial().host}
          path={initial().path}
          auth={initial().auth}
          busy={busy()}
          problem={problem()}
          clearError={() => problem.set("")}
          onConnect={(target, root, password) => connect(target, root, password)}
          onClose={() => dialog.set(false)}
        />
      </If>
    );
  }
  return {
    isProject,
    connected,
    busy,
    reveal: () => reveal(),
    reconnect,
    disconnect,
    initInstructions,
    dispose,
    Controls,
  };
}

function sessionPreview(store: DshStore) {
  const transcript = store.transcript();
  return transcript.sessionId === store.activeSessionId()
    ? suggestedPreview(transcript.items ?? [])
    : null;
}

export const execHostAppPlugin: AppPluginAdapter = {
  meta: execHostMeta,
  mountPoints: ["app.workspace.provider", "app.launcher"],
  workspaceProvider: platform.desktop
    ? {
        create: createSshWorkspace,
        sessionNotice,
      }
    : undefined,
  launcherExtension: platform.desktop
    ? ({ store, query, t, browse }) => {
        const path = workspacePath(store);
        if (!isSshPath(path)) return null;
        const text = query.trim();
        const parsed = previewTarget(text);
        const suggestion = !text && activeRemote(path) ? sessionPreview(store) : null;
        return {
          placeholder: t("搜索或输入网址、端口", "Search or enter a URL or port"),
          emptyError: invalidPreviewPort(query)
            ? t("请输入 1 到 65535 之间的端口号。", "Enter a port between 1 and 65535.")
            : undefined,
          suppressNavigate: !!parsed,
          items: [
            {
              id: "port",
              tab: "browser",
              icon: "link",
              label: t("预览远程端口", "Preview remote port") + (parsed?.port ? " " + text : ""),
              action: suggestion
                ? {
                    testID: "launcher-preview-suggestion",
                    label: t("打开 ", "Open ") + suggestion.port,
                    accessibilityLabel:
                      t("预览远程端口 ", "Preview remote port ") + suggestion.port,
                    onPress: () => browse(suggestion.target),
                  }
                : undefined,
              onSelect: () => browse(parsed ? text : ""),
            },
          ],
        };
      }
    : undefined,
};

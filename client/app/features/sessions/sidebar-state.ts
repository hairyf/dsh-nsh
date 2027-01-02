import { cleanup, computed, effect, linkedSignal, platform, signal, Storage } from "nsh";
import type {
  RpcAction,
  RpcParams,
  RpcResult,
  SessionFolder,
  SessionSummary,
  WorkspaceRecord,
} from "../../../shared/domain-types";
import { defaultPinnedWorkspaces, isAdapterDefaultWorkspace } from "../../../registry/catalog";
import { tr } from "../../../shared/i18n-catalog";
import type { SessionsDrawerProps } from "./sessions-drawer";
import type { Navigation } from "../../types/navigation";
import { activeRemote } from "../ssh-workspace/active";
import { terminalsFor } from "../ssh-workspace/terminal-session";
import { requestArchive } from "./archive";
import { sidebarVisibility } from "./sidebar-pins";
import type { Prompt } from "./sidebar-dialog";
import { pathKey, recentKey, recentSessions, toggleGroupPin, treeRows, visibleSessions, workspaceGroups, type Group, type Status, type TreeOptions } from "./workspace-tree";

// The desktop drawer remounts when leaving settings. Only Devices can rename the host.
export function observeComputerName(store: SessionsDrawerProps["store"], page: SessionsDrawerProps["activePage"]) {
  const name = linkedSignal((): string => { store.deviceScope(); return ""; });
  if (!platform.desktop) return name;
  const inDevices = computed(() => page() === "devices");
  const connected = computed(() => store.runtime().connected);
  effect(() => {
    store.deviceScope();
    if (inDevices()) return;
    connected();
    let current = true;
    void store.requestAsync<{ name: string }>("remote/gatewayStatus").then(gateway => {
      if (current) name.set(gateway?.name ?? "");
    }).catch(() => {});
    return () => { current = false; };
  });
  return name;
}

export function createSidebar(props: SessionsDrawerProps) {
  const { store } = props;
  const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
  const text = (key: string) => tr(store.settings().lang, key);
  const searching = signal(false);
  const query = signal("");
  const status = signal<Status>("all");
  const expanded = signal(false);
  const open = signal<Record<string, boolean>>({});
  const dialog = signal<Prompt | null>(null);
  const editingProject = signal<WorkspaceRecord | null>(null);
  const now = signal(Date.now());
  const clock = setInterval(() => now.set(Date.now()), 60_000);
  cleanup(() => clearInterval(clock));

  // Project pins and row ordering are local UI preferences. Session flags belong to the host.
  const key = `sidebar.view.v1:${store.settings().profile}`;
  const defaults: TreeOptions = { manual: false, archived: false, pinned: [], order: [], hideOtherWorkspaces: true };
  const options = signal(defaults);
  const failed = () => store.showNotice(t("工作区", "Workspace"), t("无法保存工作区视图偏好", "Could not save workspace preferences"), "warning");
  Storage.getItem(key).then((raw) => {
    if (!raw || options() !== defaults) return;
    const value = JSON.parse(raw) as TreeOptions;
    if (Array.isArray(value.pinned) && Array.isArray(value.order) && (value.unpinned === undefined || Array.isArray(value.unpinned))) {
      options.set({ ...defaults, ...value });
    }
  }).catch(() => store.showNotice(t("工作区", "Workspace"), t("无法读取工作区视图偏好", "Could not read workspace preferences"), "warning"));
  function setOptions(patch: Partial<TreeOptions>) {
    options.set({ ...options(), ...patch });
    Storage.setItem(key, JSON.stringify(options())).catch(failed);
  }

  const sessions = computed(() => visibleSessions(store.sessions(), status(), options().archived));
  const allGroups = computed(() =>
    workspaceGroups(
      sessions(),
      store.workspaces(),
      store.folders(),
      options(),
      t("默认工作区", "Default workspace"),
      defaultPinnedWorkspaces,
    ),
  );
  const defaultOwner = computed(() => {
    // With existing workspaces DSH only looks up the registered default. On first use it can create one.
    if (!options().hideDefaultWorkspace || !store.engineReady() || !store.workspaces().length)
      return;
    return JSON.stringify([store.deviceScope(), store.runtime().dshPid]);
  });
  const defaultId = linkedSignal((): string | undefined => {
    defaultOwner();
    return undefined;
  });
  effect(() => {
    if (!defaultOwner()) return;
    let current = true;
    void store
      .requestAsync<{ workspace?: { workspaceId: string } } | null>("dsh/rpc", {
        method: "workspace/initializeDefault",
      })
      .then((result) => {
        if (current) defaultId.set(result?.workspace?.workspaceId);
      })
      .catch(() => {
        if (current)
          store.showNotice(
            t("工作区", "Workspace"),
            t("无法识别默认工作区", "Could not identify the default workspace"),
            "warning",
          );
      });
    return () => {
      current = false;
    };
  });
  const archives = sidebarVisibility(store, "archivedWorkspaces");
  const archivedIds = computed(() => new Set(archives().hidden()));
  const archivedWorkspaces = computed(() =>
    allGroups().filter((group) => group.workspace && archivedIds().has(group.id)),
  );
  const groups = computed(() => {
    if (query().trim()) return allGroups();
    if (options().hideOtherWorkspaces) return [];
    return allGroups().filter(
      ({ workspace }) =>
        !workspace ||
        (!archivedIds().has(workspace.id) &&
          (!options().hideDefaultWorkspace ||
            (workspace.id !== defaultId() && !isAdapterDefaultWorkspace(pathKey(workspace.path))))),
    );
  });
  const recent = computed(() => {
    const modeSessions = (props.modes?.available() ?? []).flatMap(plugin => {
      const ids = plugin.modeSessionIds?.(store);
      return ids ? [ids] : [];
    });
    return recentSessions(sessions(), store.workspaces(), store.activeSessionId(), modeSessions);
  });
  const rows = computed(() => treeRows({
    id: recentKey, name: t("最近活动", "Recent activity"), sessions: query().trim() ? sessions() : recent(), pinned: false,
  }, groups(), open(), expanded(), query().trim(), status() !== "all"));
  const connected = computed(() => store.remoteHosts().filter((host) => host.connected).length);
  const navigate: Navigation = props.onNavigate;
  function newChat(ws?: WorkspaceRecord) {
    const cwd = ws?.path ?? store.transcript().cwd ?? undefined;
    const current = store.sessions().find((item) => item.id === store.activeSessionId());
    const id = ws?.id ?? current?.workspaceId ?? (cwd && store.workspaces().find((item) => pathKey(item.path) === pathKey(cwd))?.id);
    store.newDraft(cwd, id);
    navigate("chats");
  }
  function closeSearch() {
    query.set("");
    searching.set(false);
  }
  function showGroup(id: string, value: boolean) {
    open.update((prev) => ({ ...prev, [id]: value }));
    if (id === recentKey && !value) expanded.set(false);
  }
  function pinGroup(group: Group) {
    setOptions(toggleGroupPin(options(), group));
  }
  function move(group: Group, by: number) {
    const index = groups().findIndex((item) => item.id === group.id);
    const next = groups()[index + by];
    if (index < 0 || next?.pinned !== group.pinned) return;
    const order = allGroups().map((g) => g.id);
    const i = order.indexOf(group.id);
    const j = order.indexOf(next.id);
    [order[i], order[j]] = [order[j], order[i]];
    setOptions({ manual: true, order });
  }
  function update<A extends RpcAction>(action: A, args: RpcParams<A> & Record<string, unknown>) {
    if (store.call(action, args) === null) return false;
    if (action === "sessions/pin") {
      store.sessions.update((prev) => prev.map((s) => (s.id === args.sessionId ? { ...s, pinned: Boolean(args.value) } : s)));
    } else if (action === "sessions/rename") {
      store.sessions.update((prev) => prev.map((s) => (s.id === args.sessionId ? { ...s, title: String(args.title) } : s)));
    } else if (action === "folders/assign") {
      const targetId = (args.folderId as string | null) ?? null;
      const sid = String(args.sessionId);
      store.sessions.update((prev) => prev.map((s) => (s.id === sid ? { ...s, folderId: targetId } : s)));
      store.folders.update((prev) =>
        prev.map((f) => {
          const rest = f.sessionIds.filter((id) => id !== sid);
          return f.id === targetId ? { ...f, sessionIds: [...rest, sid] } : rest.length === f.sessionIds.length ? f : { ...f, sessionIds: rest };
        }),
      );
    } else if (action === "sessions/delete") {
      const removed = new Set((args.sessionIds as string[]) ?? []);
      store.sessions.update((prev) => prev.filter((s) => !removed.has(s.id)));
      store.folders.update((prev) => prev.map((f) => ({ ...f, sessionIds: f.sessionIds.filter((id) => !removed.has(id)) })));
    } else {
      store.refreshBootstrap();
    }
    return true;
  }
  function addProject() {
    props.workspaceCreator?.openModal();
  }
  function createFolder() {
    dialog.set({
      title: t("新建会话分组", "New session group"), initial: "", action: t("创建", "Create"),
      onConfirm: (name) => {
        const folder = store.call<SessionFolder>("folders/create", { name });
        if (!folder) return false;
        store.folders.update((prev) => (prev.some((f) => f.id === folder.id) ? prev : [...prev, folder]));
        showGroup(folder.id, true);
        return true;
      },
    });
  }
  function changeConnection(group: Group) {
    const path = group.workspace?.path;
    const ssh = props.ssh;
    if (!path || !ssh) return;
    const remote = activeRemote(path);
    if (!remote) return void ssh.reconnect(path);
    dialog.set({
      title: t(`断开“${group.name}”的连接？`, `Disconnect from “${group.name}”?`),
      description: terminalsFor(remote)
        ?.tabs()
        .some((tab) => tab.tmux())
        ? t(
            "普通终端将关闭，tmux 会话会在服务器上继续运行。",
            "Regular terminals will close. tmux sessions will keep running on the server.",
          )
        : t("此工作区的远程终端将关闭。", "Remote terminals in this workspace will close."),
      action: t("断开连接", "Disconnect"),
      onConfirm: async () => {
        await ssh.disconnect(remote);
        return true;
      },
    });
  }
  function removeGroup(group: Group) {
    if (activeRemote(group.workspace?.path)) {
      store.showNotice(
        group.name,
        t("请先断开 SSH 连接，再移除项目。", "Disconnect from SSH before removing this project."),
        "warning",
      );
      return;
    }
    dialog.set({
      title: t(`移除“${group.name}”？`, `Remove “${group.name}”?`), action: t("移除", "Remove"),
      description: group.folder ? t("只从侧栏移除，不会删除文件或会话。", "Files and conversations will not be deleted.")
        : t("将从 DSH 移除此工作区，其他客户端也会同步移除。不会删除磁盘文件。", "Remove this workspace from DSH and all connected clients. Files on disk will not be deleted."),
      onConfirm: async () => {
        if (await store.callAsync(group.folder ? "folders/delete" : "workspaces/delete", { id: group.id }) === null) return false;
        if (group.folder) store.folders.update((list) => list.filter((item) => item.id !== group.id));
        else store.workspaces.update((list) => list.filter((item) => item.id !== group.id));
        setOptions({
          pinned: options().pinned.filter((id) => id !== group.id),
          unpinned: options().unpinned?.filter((id) => id !== group.id),
          order: options().order.filter((id) => id !== group.id),
        });
        return true;
      },
    });
  }
  function rename(session: SessionSummary) {
    dialog.set({
      title: t("重命名会话", "Rename conversation"), initial: session.title, action: t("保存", "Save"),
      onConfirm: (title) => {
        if (!update("sessions/rename", { sessionId: session.id, title })) return false;
        if (store.activeSessionId() === session.id) store.refreshActiveTranscript();
        return true;
      },
    });
  }
  const archiving = signal<string | null>(null);
  async function archiveSession(session: SessionSummary) {
    if (archiving() !== null || dialog()) return;
    const scope = store.deviceScope();
    const pid = store.runtime().dshPid;
    const current = () =>
      store.engineReady() && store.deviceScope() === scope && store.runtime().dshPid === pid;
    archiving.set(session.id);
    try {
      const review = await requestArchive(
        session,
        t,
        async (params) =>
          current()
            ? store.requestAsync<RpcResult<"sessions/archive">>("sessions/archive", params)
            : null,
        (sessionId, value) => {
          if (!current()) return;
          if (value && store.activeSessionId() === sessionId) newChat();
          store.sessions.update((prev) =>
            prev.map((s) => (s.id === sessionId ? { ...s, archived: value } : s)),
          );
          if (value) props.onArchived?.(sessionId);
        },
      );
      if (review && current() && !dialog()) dialog.set(review);
    } catch (error) {
      if (current()) {
        store.showNotice(
          session.title,
          error instanceof Error ? error.message : String(error),
          "error",
        );
      }
    } finally {
      archiving.set(null);
    }
  }
  function removeSession(session: SessionSummary) {
    const grant=store.call<{canDelete:boolean;owner:string}>("sessions/searchArchive",{sessionId:session.id});
    if(!grant)return;
    if(!grant.canDelete){store.showNotice(session.title,t("此主机不支持永久删除，请改用归档。","This host does not support permanent deletion. Archive the conversation instead."),"warning");return;}
    dialog.set({
      title: t(`删除“${session.title}”？`, `Delete “${session.title}”?`), action: t("删除", "Delete"),
      description: t("会话记录将被永久删除，此操作无法撤销。", "This permanently deletes the conversation record."),
      onConfirm: () => {
        if (!update("sessions/delete", { sessionIds: [session.id], owner: grant.owner })) return false;
        if (store.activeSessionId() === session.id) {
          const next = store.sessions().find((s) => !s.archived && s.id !== session.id);
          if (next) store.selectSession(next.id);
          else store.newDraft();
        }
        return true;
      },
    });
  }
  return {
    store,
    t,
    text,
    searching,
    query,
    status,
    expanded,
    dialog,
    now,
    options,
    setOptions,
    archivedWorkspaces,
    archiveWorkspace: (id: string, value: boolean) => archives().setHidden(id, value),
    groups,
    rows,
    connected,
    navigate,
    newChat,
    closeSearch,
    showGroup,
    pinGroup,
    move,
    update,
    addProject,
    createFolder,
    editingProject,
    get ssh() {
      return props.ssh;
    },
    changeConnection,
    removeGroup,
    rename,
    removeSession,
    archiveSession,
    archiving,
    selected: (id: string) => props.activePage() === "chats" && store.activeSessionId() === id,
    select: (id: string) => { if (!store.engineReady()) return; store.selectSession(id); navigate("chats"); },
  };
}

export type Sidebar = ReturnType<typeof createSidebar>;

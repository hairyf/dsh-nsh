import { cleanup, computed, signal, Storage } from "nsh";
import type { RpcAction, RpcParams, SessionFolder, SessionSummary, WorkspaceRecord } from "../../../../shared/domain-types";
import { tr } from "../../../../shared/i18n-catalog";
import type { SessionsDrawerProps } from "./sessions-drawer";
import type { Navigation } from "../../types/navigation";
import type { Prompt } from "./sidebar-dialog";
import { pathKey, recentKey, treeRows, visibleSessions, workspaceGroups, type Group, type Status, type TreeOptions } from "./workspace-tree";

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
  const now = signal(Date.now());
  const clock = setInterval(() => now.set(Date.now()), 60_000);
  cleanup(() => clearInterval(clock));

  // Project pins and row ordering are local UI preferences. Session flags belong to the host.
  const key = `sidebar.view.v1:${store.settings().profile}`;
  const defaults: TreeOptions = { manual: false, archived: false, pinned: [], order: [] };
  const options = signal(defaults);
  const failed = () => store.showNotice(t("工作区", "Workspace"), t("无法保存工作区视图偏好", "Could not save workspace preferences"), "warning");
  Storage.getItem(key).then((raw) => {
    if (!raw || options() !== defaults) return;
    const value = JSON.parse(raw) as TreeOptions;
    if (Array.isArray(value.pinned) && Array.isArray(value.order)) options.set(value);
  }).catch(() => store.showNotice(t("工作区", "Workspace"), t("无法读取工作区视图偏好", "Could not read workspace preferences"), "warning"));
  function setOptions(patch: Partial<TreeOptions>) {
    options.set({ ...options(), ...patch });
    Storage.setItem(key, JSON.stringify(options())).catch(failed);
  }

  const sessions = computed(() => visibleSessions(store.sessions(), status(), options().archived));
  const groups = computed(() => workspaceGroups(sessions(), store.workspaces(), store.folders(), options()));
  const rows = computed(() => treeRows({
    id: recentKey, name: t("最近活动", "Recent activity"), sessions: sessions(), pinned: false,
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
  }
  function pinGroup(group: Group) {
    const pins = options().pinned;
    setOptions({ pinned: group.pinned ? pins.filter((id) => id !== group.id) : [...pins, group.id] });
  }
  function move(group: Group, by: number) {
    const order = groups().map((g) => g.id);
    const i = order.indexOf(group.id);
    if (i < 0 || groups()[i + by]?.pinned !== group.pinned) return;
    [order[i], order[i + by]] = [order[i + by], order[i]];
    setOptions({ manual: true, order });
  }
  function update<A extends RpcAction>(action: A, args: RpcParams<A> & Record<string, unknown>) {
    if (store.call(action, args) === null) return false;
    store.refreshBootstrap();
    return true;
  }
  function addProject() {
    dialog.set({
      title: t("打开项目文件夹", "Open project folder"), action: t("打开", "Open"), directory: true,
      initial: store.transcript().cwd ?? store.workspaces()[0]?.path ?? "",
      onConfirm: (path) => {
        const existing = store.workspaces().find((ws) => !ws.execHostId && pathKey(ws.path) === pathKey(path));
        const ws = existing ?? store.call<WorkspaceRecord>("workspaces/create", { path });
        if (!ws) return false;
        if (!existing) store.refreshBootstrap();
        showGroup(ws.id, true);
        newChat(ws);
        return true;
      },
    });
  }
  function createFolder() {
    dialog.set({
      title: t("新建会话分组", "New session group"), initial: "", action: t("创建", "Create"),
      onConfirm: (name) => {
        const folder = store.call<SessionFolder>("folders/create", { name });
        if (!folder) return false;
        store.refreshBootstrap();
        showGroup(folder.id, true);
        return true;
      },
    });
  }
  function removeGroup(group: Group) {
    dialog.set({
      title: t(`移除“${group.name}”？`, `Remove “${group.name}”?`), action: t("移除", "Remove"),
      description: t("只从侧栏移除，不会删除文件或会话。", "Files and conversations will not be deleted."),
      onConfirm: () => {
        if (!update(group.folder ? "folders/delete" : "workspaces/delete", { id: group.id })) return false;
        setOptions({ pinned: options().pinned.filter((id) => id !== group.id), order: options().order.filter((id) => id !== group.id) });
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
  function archiveSession(session: SessionSummary) {
    const sessionId = session.id;
    const value = !session.archived;
    const result = store.call<{ sessionId: string; flag: string; value: boolean }>("sessions/archive", { sessionId, value });
    if (result?.sessionId !== sessionId || result.flag !== "archive" || result.value !== value) return;
    if (value && store.activeSessionId() === sessionId) newChat();
    store.refreshBootstrap();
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
    store, t, text, searching, query, status, expanded, dialog, now, options, setOptions, groups, rows,
    connected, navigate, newChat, closeSearch, showGroup, pinGroup, move, update, addProject, createFolder,
    removeGroup, rename, removeSession, archiveSession,
    selected: (id: string) => props.activePage() === "chats" && store.activeSessionId() === id,
    select: (id: string) => { store.selectSession(id); navigate("chats"); },
  };
}

export type Sidebar = ReturnType<typeof createSidebar>;

import { batch, cleanup, computed, effect, signal, Storage, untracked } from "nsh";
import { createFilePicker, isLocalPickerDevice, storePickerSource } from "../../ui/file-picker";
import type { DshStore } from "../../../shared/app-store";
import type { TerminalSessionInfo, WorkspaceRecord } from "../../../shared/domain-types";
import { isSshPath } from "../../../shared/ssh-workspace";
import {
  buildCloneCommand,
  extractGitError,
  formatWorkspaceName,
  joinPath,
  normalizePathKey,
  parentPath,
  parseGitProgress,
  parseGitRepoName,
  pathBasename,
  type NameFormat,
} from "./workspace-format";

export type CreatorTab = "local" | "remote";

export interface PendingFolder {
  key: string;
  path: string;
  rawName: string;
  customName?: string;
}

export type RemoteCloneStatus = "pending" | "cloning" | "done" | "error";

export interface RemoteCloneItem {
  id: string;
  url: string;
  repoName: string;
  customName?: string;
  targetDir: string;
  status: RemoteCloneStatus;
  percent: number;
  stage: string;
  error?: string;
  workspaceId?: string;
  termId?: string;
}

const MAX_SUBDIRECTORIES = 500;
const MAX_CONCURRENT_CLONES = 3;
const CLONE_DIR_STORAGE_KEY = "desktop.workspaceCreator.cloneDir";

interface TerminalReadResult {
  id: string;
  offset: number;
  data: string;
  reset: boolean;
  running: boolean;
}

export function createWorkspaceCreator(store: DshStore, onCreated: (ws: WorkspaceRecord) => void) {
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);

  const open = signal(false);
  const minimized = signal(false);
  const tab = signal<CreatorTab>("local");
  const initialSource = signal<"ssh" | undefined>(undefined);
  const format = signal<NameFormat | null>(null);
  const localItems = signal<PendingFolder[]>([]);
  const loadingSubfolders = signal(false);
  const submittingLocal = signal(false);
  const remoteItems = signal<RemoteCloneItem[]>([]);
  const notice = signal<string | null>(null);
  const error = signal<string | null>(null);

  const localWorkspace = (ws: WorkspaceRecord) => !ws.execHostId && !isSshPath(ws.path);
  const picker = createFilePicker(t);
  const defaultDialogDir = () => storePickerSource(store).directory || undefined;
  const fallbackBaseDir = () => parentPath(defaultDialogDir() ?? "");
  const cloneBaseDir = signal("");
  const storageKey = () => CLONE_DIR_STORAGE_KEY + ":" + store.deviceScope();
  let generation = 0;
  const cancelSelection = () => {
    generation++;
    picker.cancel();
    loadingSubfolders.set(false);
  };
  const saveBaseDir = (dir: string) => {
    cloneBaseDir.set(dir);
    if (isLocalPickerDevice(store)) void Storage.setItem(storageKey(), dir).catch(() => {});
  };

  let remoteSeq = 0;
  let notifiedCreated = false;
  const pollers = new Map<string, ReturnType<typeof setInterval>>();
  const activeJobs = new Set<string>();
  const pendingQueue: string[] = [];

  const stopPoller = (id: string) => {
    const timer = pollers.get(id);
    if (timer !== undefined) {
      clearInterval(timer);
      pollers.delete(id);
    }
  };

  let ownerKey = "";
  effect(() => {
    const key = storageKey(), local = isLocalPickerDevice(store);
    const owner = JSON.stringify([key, local]);
    if (ownerKey === owner) return;
    const changed = !!ownerKey;
    ownerKey = owner;
    if (changed) untracked(() => {
      cancelSelection();
      open.set(false);
      minimized.set(false);
      localItems.set([]);
      remoteItems.set([]);
      cloneBaseDir.set("");
      for (const timer of pollers.values()) clearInterval(timer);
      pollers.clear();
      activeJobs.clear();
      pendingQueue.length = 0;
    });
    if (local) void Storage.getItem(key).then(saved => {
          if (saved && !isSshPath(saved) && ownerKey === owner && !cloneBaseDir())
            cloneBaseDir.set(saved);
    }, () => {});
  });

  cleanup(() => {
    cancelSelection();
    for (const timer of pollers.values()) clearInterval(timer);
    pollers.clear();
  });

  const existingByPath = computed(() => {
    const map = new Map<string, WorkspaceRecord>();
    for (const ws of store.workspaces()) {
      if (localWorkspace(ws)) map.set(normalizePathKey(ws.path), ws);
    }
    return map;
  });

  const effectiveLocalName = (item: PendingFolder) =>
    item.customName ?? formatWorkspaceName(item.rawName, format());

  const effectiveRemoteName = (item: RemoteCloneItem) =>
    item.customName ?? formatWorkspaceName(item.repoName, format());

  const localValidation = computed(() => {
    const invalidKeys = new Set<string>();
    let firstError: string | null = null;
    const seenNames = new Map<string, string>();
    const existing = store.workspaces().filter(localWorkspace);

    for (const item of localItems()) {
      const name = effectiveLocalName(item).trim();
      if (!name) {
        invalidKeys.add(item.key);
        firstError ??= t("工作区名称不能为空。", "Workspace name cannot be empty.");
        continue;
      }
      const conflictExisting = existing.some(
        (ws) => normalizePathKey(ws.path) !== item.key && ws.name === name,
      );
      if (conflictExisting) {
        invalidKeys.add(item.key);
        firstError ??= t(`工作区名称“${name}”重复，请点击对应项修改名称。`, `Duplicate workspace name "${name}". Click the item to rename it.`);
        continue;
      }
      const prev = seenNames.get(name);
      if (prev) {
        invalidKeys.add(prev);
        invalidKeys.add(item.key);
        firstError ??= t(`工作区名称“${name}”重复，请点击对应项修改名称。`, `Duplicate workspace name "${name}". Click the item to rename it.`);
      } else {
        seenNames.set(name, item.key);
      }
    }
    return { invalidKeys, firstError };
  });

  const remoteValidation = computed(() => {
    const invalidIds = new Set<string>();
    let firstError: string | null = null;
    const seenNames = new Map<string, string>();
    const seenDirs = new Map<string, string>();
    const existing = store.workspaces().filter(localWorkspace);

    for (const item of remoteItems()) {
      if (item.status === "done") continue;
      const name = effectiveRemoteName(item).trim();
      if (!name) {
        invalidIds.add(item.id);
        firstError ??= t("工作区名称不能为空。", "Workspace name cannot be empty.");
        continue;
      }
      if (existing.some((ws) => ws.name === name && normalizePathKey(ws.path) !== normalizePathKey(item.targetDir))) {
        invalidIds.add(item.id);
        firstError ??= t(`工作区名称“${name}”已存在，请修改名称。`, `Workspace name "${name}" already exists.`);
        continue;
      }
      const prevName = seenNames.get(name);
      if (prevName) {
        invalidIds.add(prevName);
        invalidIds.add(item.id);
        firstError ??= t(`工作区名称“${name}”重复，请修改名称。`, `Duplicate workspace name "${name}".`);
        continue;
      }
      seenNames.set(name, item.id);

      const dir = item.targetDir.trim();
      if (!dir) {
        invalidIds.add(item.id);
        firstError ??= t("克隆目录不能为空。", "Clone directory cannot be empty.");
        continue;
      }
      const dirKey = normalizePathKey(dir);
      const prevDir = seenDirs.get(dirKey);
      if (prevDir) {
        invalidIds.add(prevDir);
        invalidIds.add(item.id);
        firstError ??= t("多个仓库的目标目录不能相同。", "Target directories must be unique.");
      } else {
        seenDirs.set(dirKey, item.id);
      }
    }
    return { invalidIds, firstError };
  });

  const isCloning = computed(() => remoteItems().some((i) => i.status === "cloning"));
  const activeOrFinishedRemoteItems = computed(() => remoteItems().filter((i) => i.status !== "pending"));
  const pendingRemoteCount = computed(() => remoteItems().filter((i) => i.status === "pending").length);
  const doneRemoteCount = computed(() => remoteItems().filter((i) => i.status === "done").length);
  const errorRemoteCount = computed(() => remoteItems().filter((i) => i.status === "error").length);

  const mergeLocalPaths = (paths: string[]) => {
    const existing = localItems();
    const seen = new Set(existing.map((i) => i.key));
    const additions: PendingFolder[] = [];
    for (const raw of paths) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      const key = normalizePathKey(cleaned);
      if (seen.has(key)) continue;
      seen.add(key);
      additions.push({ key, path: cleaned, rawName: pathBasename(cleaned) });
    }
    if (additions.length > 0) {
      localItems.set([...existing, ...additions]);
    }
  };

  function pickFailed() {
    error.set(t("无法选择目录，请检查访问权限。", "Cannot choose a folder. Check access permissions."));
    return [];
  }

  async function pickLocalFolders(subfolders = false) {
    if (submittingLocal() || loadingSubfolders()) return;
    const token = ++generation;
    const source = storePickerSource(store, undefined, () => token === generation && open() && tab() === "local");
    const paths = await picker.pick({
      ...source, mode: "directory", multiple: !subfolders,
      title: subfolders ? t("选择父目录", "Select parent folder") : t("选择目录", "Select folders"),
    }).catch(pickFailed);
    const parent = paths[0];
    if (!parent || !source.valid?.()) return;
    error.set(null);
    notice.set(null);
    if (!subfolders) {
      mergeLocalPaths(paths);
      return;
    }
    loadingSubfolders.set(true);
    try {
      const { entries, truncated } = await source.list(parent, false);
      if (!source.valid?.()) return;
      const subdirs = entries
        .filter(e => e.isDir !== false && !e.name.startsWith("."))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
      const capped = subdirs.slice(0, MAX_SUBDIRECTORIES);
      mergeLocalPaths(capped.map(e => e.path));
      if (truncated || subdirs.length > MAX_SUBDIRECTORIES) {
        notice.set(t(`子目录较多，已加载前 ${capped.length} 个目录。`, `Loaded the first ${capped.length} subfolders.`));
      } else if (!subdirs.length) {
        notice.set(t("所选目录下没有可添加的子目录。", "No subfolders found in the selected directory."));
      }
    } catch {
      if (source.valid?.()) error.set(t("无法读取所选目录的子目录。", "Could not list subfolders in this directory."));
    } finally {
      if (token === generation) loadingSubfolders.set(false);
    }
  }

  function renameLocalItem(key: string, nextName: string) {
    const trimmed = nextName.trim();
    localItems.update((list) =>
      list.map((item) => {
        if (item.key !== key) return item;
        if (!trimmed) return item;
        const formatted = formatWorkspaceName(item.rawName, format());
        return { ...item, customName: trimmed === formatted ? undefined : trimmed };
      }),
    );
  }

  function removeLocalItem(key: string) {
    localItems.update((list) => list.filter((i) => i.key !== key));
  }

  async function createProject(name: string) {
    if (submittingLocal() || !isLocalPickerDevice(store) || localItems().length) return;
    const token = generation;
    submittingLocal.set(true);
    error.set(null);
    try {
      const folder = await store.requestAsync<{ path: string }>("workspaces/createProjectFolder", { name: name.trim() });
      if (token !== generation) return;
      // Keep the new folder selected if workspace registration needs a retry.
      mergeLocalPaths([folder.path]);
    } catch (e) {
      if (token !== generation) return;
      error.set(String(e).includes("files/exists")
        ? t("项目文件夹已存在，请更换名称或选择已有目录。", "This project already exists. Choose another name or open the existing folder.")
        : t("无法创建项目，请检查项目名称和目录权限。", "Cannot create the project. Check its name and folder permissions."));
      return;
    } finally {
      if (token === generation) submittingLocal.set(false);
    }
    confirmLocal();
  }

  function confirmLocal(): boolean {
    if (submittingLocal()) return false;
    const list = localItems();
    const token = generation;
    if (list.length === 0 || localValidation().firstError) return false;
    submittingLocal.set(true);
    error.set(null);
    setTimeout(async () => {
      let firstCreated: WorkspaceRecord | null = null;
      try {
        const existing = existingByPath();
        for (const item of list) {
          if (token !== generation) return;
          const name = effectiveLocalName(item).trim();
          const found = existing.get(item.key);
          if (found) {
            firstCreated ??= found;
            continue;
          }
          const ws = await store.callAsync<WorkspaceRecord>("workspaces/create", { path: item.path, name });
          if (!ws || token !== generation) return;
          store.workspaces.update(prev => prev.some(w => w.id === ws.id) ? prev : [...prev, ws]);
          firstCreated ??= ws;
        }
        if (firstCreated) onCreated(firstCreated);
        open.set(false);
      } finally {
        submittingLocal.set(false);
      }
    }, 0);
    return true;
  }

  function updateRemote(id: string, patch: Partial<RemoteCloneItem>) {
    remoteItems.update((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }

  function addRemoteUrls(raw: string): { added: number; invalid: string[] } {
    error.set(null);
    notice.set(null);
    const tokens = raw.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
    if (tokens.length === 0) return { added: 0, invalid: [] };

    const existing = remoteItems();
    const seenUrls = new Set(existing.map((i) => i.url.toLowerCase()));
    const base = cloneBaseDir() || fallbackBaseDir();
    if (!cloneBaseDir() && base) cloneBaseDir.set(base);

    const additions: RemoteCloneItem[] = [];
    const invalid: string[] = [];

    for (const token of tokens) {
      const repoName = parseGitRepoName(token);
      if (!repoName) {
        invalid.push(token);
        continue;
      }
      if (seenUrls.has(token.toLowerCase())) continue;
      seenUrls.add(token.toLowerCase());
      remoteSeq += 1;
      additions.push({
        id: `clone-${Date.now()}-${remoteSeq}`,
        url: token,
        repoName,
        targetDir: base ? joinPath(base, repoName) : repoName,
        status: "pending",
        percent: 0,
        stage: "",
      });
    }

    if (additions.length > 0) {
      remoteItems.set([...existing, ...additions]);
    }
    if (invalid.length > 0) {
      error.set(
        t(
          `以下地址不是有效的 Git 仓库地址：${invalid.join(", ")}`,
          `Invalid Git repository URL(s): ${invalid.join(", ")}`,
        ),
      );
    }
    return { added: additions.length, invalid };
  }

  function renameRemoteItem(id: string, nextName: string) {
    const trimmed = nextName.trim();
    if (!trimmed) return;
    remoteItems.update((list) =>
      list.map((item) => {
        if (item.id !== id) return item;
        const formatted = formatWorkspaceName(item.repoName, format());
        return { ...item, customName: trimmed === formatted ? undefined : trimmed };
      }),
    );
  }

  async function pickRemoteTargetDir(id: string) {
    const item = remoteItems().find(i => i.id === id);
    if (!item || (item.status !== "pending" && item.status !== "error")) return;
    const token = ++generation;
    const parent = item.targetDir === item.repoName ? "" : parentPath(item.targetDir);
    const source = storePickerSource(store, parent || cloneBaseDir(), () =>
      token === generation && open() && tab() === "remote" && remoteItems().includes(item));
    const [picked] = await picker.pick({ ...source, mode: "directory", title: t("选择克隆目录", "Select clone directory") }).catch(pickFailed);
    if (!picked || !source.valid?.()) return;
    error.set(null);
    const exact = pathBasename(picked).toLowerCase() === item.repoName.toLowerCase();
    saveBaseDir(exact ? parentPath(picked) : picked);
    updateRemote(id, { targetDir: exact ? picked : joinPath(picked, item.repoName) });
  }

  function removeRemoteItem(id: string) {
    const item = remoteItems().find((i) => i.id === id);
    if (!item || item.status === "cloning") return;
    stopPoller(id);
    remoteItems.update((list) => list.filter((i) => i.id !== id));
  }

  const pumpQueue = () => {
    while (activeJobs.size < MAX_CONCURRENT_CLONES && pendingQueue.length > 0) {
      const id = pendingQueue.shift()!;
      const item = remoteItems().find((i) => i.id === id);
      if (!item || item.status === "done") continue;
      runCloneJob(item);
    }
  };

  function finishJob(id: string, termId: string) {
    stopPoller(id);
    activeJobs.delete(id);
    store.call("terminal/close", { id: termId });
    pumpQueue();
  }

  function runCloneJob(item: RemoteCloneItem) {
    const id = item.id;
    // terminal/create runs on the service machine, not the paired computer.
    if (!isLocalPickerDevice(store)) {
      updateRemote(id, { status: "error", stage: "", error: t("当前设备不支持远程克隆。", "Remote cloning is unavailable on this device.") });
      return;
    }
    const owner = store.deviceScope();
    activeJobs.add(id);
    const workspaceName = effectiveRemoteName(item).trim() || item.repoName;
    const cwd = defaultDialogDir();
    const term = store.call<TerminalSessionInfo>("terminal/create", {
      cwd,
      owner: "@clone",
      title: `clone:${item.repoName}`,
    });
    if (!term) {
      activeJobs.delete(id);
      updateRemote(id, {
        status: "error",
        stage: "",
        error: t("无法启动克隆终端。", "Failed to start clone process."),
      });
      pumpQueue();
      return;
    }

    updateRemote(id, {
      status: "cloning",
      percent: 2,
      stage: t("准备克隆…", "Preparing clone…"),
      error: undefined,
      termId: term.id,
    });

    const cmd = buildCloneCommand(term.shell, item.url, item.targetDir);
    if (!store.call("terminal/write", { id: term.id, data: `${cmd}\r\n` })) {
      finishJob(id, term.id);
      updateRemote(id, {
        status: "error",
        stage: "",
        error: t("无法发送克隆命令。", "Failed to send clone command."),
      });
      return;
    }

    let offset = 0;
    let accumulated = "";
    let percent = 2;
    let stage = t("准备克隆…", "Preparing clone…");

    const timer = setInterval(async () => {
      const res = store.call<TerminalReadResult>("terminal/read", { id: term.id, offset });
      if (!res) {
        finishJob(id, term.id);
        updateRemote(id, {
          status: "error",
          stage: "",
          error: t("读取克隆进度失败。", "Lost connection to clone process."),
        });
        return;
      }

      offset = res.offset;
      if (res.data) {
        accumulated += res.data;
        if (accumulated.length > 64_000) {
          accumulated = accumulated.slice(-48_000);
        }
        const parsed = parseGitProgress(res.data, percent);
        percent = parsed.percent;
        if (parsed.stage) stage = parsed.stage;
      }

      if (accumulated.includes("__DSH_CLONE_OK__")) {
        finishJob(id, term.id);
        const ws = await store.callAsync<WorkspaceRecord>("workspaces/create", {
          path: item.targetDir,
          name: workspaceName,
        });
        if (owner !== store.deviceScope()) return;
        if (!ws) {
          updateRemote(id, {
            status: "error",
            percent,
            stage: "",
            error: t("克隆已完成，但添加到工作区失败。", "Cloned, but failed to add workspace."),
          });
          return;
        }
        store.workspaces.update((prev) => (prev.some((w) => w.id === ws.id) ? prev : [...prev, ws]));
        updateRemote(id, {
          status: "done",
          percent: 100,
          stage: t("已添加到工作区", "Added to workspaces"),
          workspaceId: ws.id,
          termId: undefined,
        });
        if (!notifiedCreated) {
          notifiedCreated = true;
          onCreated(ws);
        }
        return;
      }

      if (accumulated.includes("__DSH_CLONE_ERR__") || !res.running) {
        finishJob(id, term.id);
        updateRemote(id, {
          status: "error",
          percent,
          stage: "",
          error: extractGitError(accumulated),
          termId: undefined,
        });
        return;
      }

      updateRemote(id, { percent, stage });
    }, 200);

    pollers.set(id, timer);
  }

  function startClones(): boolean {
    const pending = remoteItems().filter((i) => i.status === "pending");
    if (pending.length === 0 || remoteValidation().firstError) return false;
    error.set(null);
    notice.set(null);
    notifiedCreated = false;
    for (const item of pending) {
      updateRemote(item.id, {
        status: "cloning",
        percent: 2,
        stage: t("等待队列…", "Queued…"),
        error: undefined,
      });
      pendingQueue.push(item.id);
    }
    pumpQueue();
    return true;
  }

  function retryRemoteItem(id: string) {
    const item = remoteItems().find((i) => i.id === id);
    if (!item || item.status !== "error") return;
    error.set(null);
    updateRemote(id, {
      status: "cloning",
      percent: 2,
      stage: t("准备重试…", "Retrying…"),
      error: undefined,
    });
    pendingQueue.push(id);
    pumpQueue();
  }

  function openModal(source?: "ssh") {
    if (!store.engineReady()) {
      store.showNotice(t("工作区", "Workspace"), t("请先连接 DSH 再添加工作区。", "Connect to DSH before adding a workspace."), "warning");
      return;
    }
    batch(() => {
      localItems.set([]);
      loadingSubfolders.set(false);
      submittingLocal.set(false);
      notice.set(null);
      error.set(null);
      initialSource.set(source);
      if (!isCloning()) {
        if (!remoteItems().some((i) => i.status !== "done")) {
          remoteItems.set([]);
        }
        tab.set(source === "ssh" ? "remote" : "local");
      } else {
        tab.set("remote");
      }
      minimized.set(false);
      open.set(true);
    });
  }

  function minimize() {
    cancelSelection();
    batch(() => {
      open.set(false);
      minimized.set(true);
    });
  }

  function restore() {
    batch(() => {
      minimized.set(false);
      tab.set("remote");
      open.set(true);
    });
  }

  function closeModal() {
    cancelSelection();
    if (isCloning()) {
      minimize();
      return;
    }
    batch(() => {
      open.set(false);
      minimized.set(false);
      if (!remoteItems().some((i) => i.status === "error")) {
        remoteItems.set([]);
      }
    });
  }

  function dismissMinimized() {
    if (isCloning()) return;
    batch(() => {
      remoteItems.set([]);
      minimized.set(false);
    });
  }

  return {
    store,
    t,
    open,
    minimized,
    tab,
    initialSource,
    format,
    localItems,
    loadingSubfolders,
    submittingLocal,
    remoteItems,
    cloneBaseDir,
    notice,
    error,
    existingByPath,
    effectiveLocalName,
    effectiveRemoteName,
    localValidation,
    remoteValidation,
    isCloning,
    activeOrFinishedRemoteItems,
    pendingRemoteCount,
    doneRemoteCount,
    errorRemoteCount,
    pickLocalFolders,
    picker,
    pickLocalSubfolders: () => pickLocalFolders(true),
    renameLocalItem,
    removeLocalItem,
    createProject,
    confirmLocal,
    addRemoteUrls,
    renameRemoteItem,
    pickRemoteTargetDir,
    removeRemoteItem,
    startClones,
    retryRemoteItem,
    openModal,
    minimize,
    restore,
    closeModal,
    dismissMinimized,
  };
}

export type WorkspaceCreator = ReturnType<typeof createWorkspaceCreator>;

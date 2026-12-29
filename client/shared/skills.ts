import { cleanup, computed, signal, Storage } from "nsh";
import type { DshStore } from "./app-store";
import type {
  InstalledSkill,
  MarketSkill,
  RpcAction,
  RpcParams,
  RpcResult,
  SkillSource,
} from "./contracts/rpc";
import { isLocalPickerDevice } from "./workspace-access";

export type SkillsTab = "installed" | "repositories" | "market";

type MarketSection = {
  id: string;
  title: string;
  rows: MarketSkill[];
  cursor?: string;
  loading: boolean;
  error: string;
};

function unsupported(cause: unknown, action: string) {
  const message = cause instanceof Error ? cause.message : String(cause);
  return message === "skills/invalid-action" || message === "unknown dispatch action: " + action;
}

export function skillRepository(url: string) {
  const match = /^https:\/\/github\.com\/([\w. -]+)\/([\w. -]+)(?:\/|$)/.exec(
    url.trim().toLowerCase(),
  );
  if (!match) return null;
  const owner = match[1];
  const repo = match[2].replace(/\.git$/, "");
  if (!repo) return null;
  const title = (part: string) =>
    part
      .split(/[-_ ]+/)
      .filter(Boolean)
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join(" ") || part;
  return {
    url: "https://github.com/" + owner + "/" + repo,
    title: title(owner) + " / " + title(repo),
  };
}

function target(store: DshStore) {
  const transcript = store.transcript();
  return {
    sessionId: transcript.backend === "dsh" ? store.activeSessionId() : null,
    cwd: transcript.cwd || store.workspaces()[0]?.path || null,
  };
}

export function skillsScope(store: DshStore) {
  const { connected, dshPid } = store.runtime();
  return JSON.stringify([
    store.deviceScope(),
    connected,
    dshPid,
    isLocalPickerDevice(store),
    target(store),
  ]);
}

const skillErrors: Record<string, [string, string]> = {
  "skills/system-unavailable": [
    "无法加载系统技能，请重试",
    "Could not load system skills. Try again.",
  ],
  "skills/repository-changed": [
    "仓库中的技能已变更，请刷新后重新确认",
    "The repository's skills changed. Refresh and review the list again.",
  ],
  "skills/rollback-failed": [
    "无法恢复全部技能，请刷新并检查已安装列表",
    "Some skills could not be restored. Refresh and check your installed skills.",
  ],
  "skills/invalid-repository": [
    "请输入公开 GitHub 仓库或仓库内文件夹的 HTTPS 地址",
    "Enter the HTTPS URL of a public GitHub repository or a folder in it.",
  ],
  "skills/import-timeout": ["仓库下载超时，请重试", "Repository download timed out. Try again."],
  "skills/invalid-request": ["导入请求无效，请重试", "Invalid import request. Try again."],
  "skills/import-busy": ["仓库正在导入，请稍后重试", "Import in progress. Try again later."],
  "skills/invalid-source": [
    "请检查来源名称和 HTTPS 公开地址",
    "Check the source name and public HTTPS address",
  ],
  "skills/market-changed": [
    "市场源已变更，请刷新后重试",
    "Market sources changed. Refresh and try again.",
  ],
  "skills/manifest-not-found": ["找不到 SKILL.md", "SKILL.md was not found"],
  "skills/already-installed": [
    "技能已经安装，请刷新列表",
    "Skill already installed. Refresh the list.",
  ],
  "skills/invalid-package": ["技能包格式无效", "Invalid skill package"],
  "skills/too-large": ["技能包过大", "Skill package is too large"],
  "skills/not-found": ["找不到该技能，请刷新列表", "Skill not found. Refresh the list."],
  "skills/device-changed": ["设备已切换，请重试", "Device changed. Try again."],
  "skills/local-only": ["此操作仅适用于本机", "This action is only available locally"],
  "skills/invalid-file": ["请选择包含 SKILL.md 的文件夹", "Choose a folder containing SKILL.md"],
  "skills/frontmatter": ["SKILL.md 的头部信息无效", "Invalid SKILL.md front matter"],
  "skills/invalid-result": ["市场返回的技能信息无效", "The skill market returned invalid data"],
  "skills/query-too-long": ["搜索内容过长，请缩短后重试", "Shorten your search and try again"],
  "skills/file-too-large": ["SKILL.md 文件过大", "SKILL.md is too large"],
};

export function createSkills(store: DshStore) {
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  function errorText(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return message.replace(/skills\/[a-z0-9-]+/g, (code) => {
      const translation = skillErrors[code];
      if (translation) return t(...translation);
      if (code.startsWith("skills/http-"))
        return t("请求失败", "Request failed") + " (HTTP " + code.slice(12) + ")";
      return code;
    });
  }
  const scope = skillsScope(store);
  const local = isLocalPickerDevice(store);
  const params = target(store);
  const namesKey = "skills.marketNames." + store.deviceScope();
  const marketNames = signal<Record<string, string>>({});
  let namesLoaded = false;
  const tab = signal<SkillsTab>("installed");
  const query = signal({ installed: "", repositories: "", market: "" });
  const search = () => query()[tab()];
  const installed = signal<InstalledSkill[]>([]);
  const markets = signal<MarketSection[]>([]);
  const userSkills = computed(
    () =>
      new Set(
        installed()
          .filter((skill) => skill.source === "user")
          .map((skill) => skill.name.toLowerCase()),
      ),
  );
  const isInstalled = (item: MarketSkill) =>
    userSkills().has((marketNames()[item.id] ?? item.name).toLowerCase());
  const busy = signal("");
  const loading = signal(false);
  const error = signal("");
  const systemLoading = signal(false);
  const systemError = signal("");
  const actionError = signal("");
  const importProgress = signal<RpcResult<"skills/importProgress">>({
    stage: "pending",
    completed: 0,
  });
  let progressTimer: ReturnType<typeof setTimeout> | undefined;
  let mounted = true;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const current = () => mounted && skillsScope(store) === scope;
  cleanup(() => {
    mounted = false;
    clearTimeout(timer);
    clearTimeout(progressTimer);
  });

  const matches = (text: string) => text.toLowerCase().includes(search().trim().toLowerCase());
  const rows = computed(() =>
    installed().filter((skill) =>
      matches([skill.name, skill.description, skill.whenToUse, skill.path].join(" ")),
    ),
  );
  const personal = computed(() => rows().filter((skill) => skill.source !== "host"));
  const system = computed(() => rows().filter((skill) => skill.source === "host"));
  const repositories = computed(() => {
    const groups = new Map<
      string,
      { url: string; title: string; names: string[]; rows: InstalledSkill[] }
    >();
    const visible = new Set(rows());
    // Confirm deletion against the whole repository, including hidden and disabled skills.
    for (const item of installed()) {
      if (!item.repository) continue;
      const repo = skillRepository(item.repository);
      if (!repo) continue;
      let group = groups.get(repo.url);
      if (!group) {
        group = { ...repo, names: [], rows: [] };
        groups.set(repo.url, group);
      }
      group.names.push(item.name);
      if (
        visible.has(item) ||
        matches(group.title) ||
        matches(group.url) ||
        matches(item.repository)
      )
        group.rows.push(item);
    }
    return [...groups.values()].filter((group) => group.rows.length);
  });

  function request<A extends Extract<RpcAction, `skills/${string}`>>(
    action: A,
    args: RpcParams<A>,
  ) {
    if (!current() || !store.runtime().connected)
      throw new Error(t("设备已断开连接", "Device disconnected"));
    if (
      !local &&
      ((action !== "skills/list" && action !== "skills/inventory") || !params.sessionId)
    ) {
      throw new Error(t("请打开远程会话以查看技能", "Open a remote session to view skills"));
    }
    return store.requestAsync<RpcResult<A>>(action, args);
  }

  // Market titles and the canonical name in SKILL.md can differ. Only the
  // live user inventory determines whether that name is actually installed.
  async function readMarketNames() {
    try {
      const names = JSON.parse((await Storage.getItem(namesKey)) || "{}");
      if (
        names &&
        typeof names === "object" &&
        !Array.isArray(names) &&
        Object.values(names).every((value) => typeof value === "string")
      )
        return names as Record<string, string>;
    } catch {
      // Missing cache entries fall back to the marketplace name.
    }
    return {};
  }

  async function inventory(): Promise<RpcResult<"skills/inventory">> {
    try {
      return await request("skills/inventory", params);
    } catch (cause) {
      if (!unsupported(cause, "skills/inventory")) throw cause;
      return { items: await request("skills/list", params) };
    }
  }

  async function firstMarketPage() {
    const query = search().trim();
    let page: RpcResult<"skills/marketPage">;
    try {
      page = await request("skills/marketPage", { query });
    } catch (cause) {
      if (!unsupported(cause, "skills/marketPage")) throw cause;
      page = { items: await request("skills/market", { query }), next: {} };
    }
    const groups = new Map<string, MarketSection>();
    function group(id: string, title: string) {
      let section = groups.get(id);
      if (!section) {
        section = { id, title, rows: [], cursor: page.next[id], loading: false, error: "" };
        groups.set(id, section);
      }
      return section;
    }
    for (const item of page.items) {
      const section = group(item.sourceId, item.marketName);
      if (!section.rows.some((row) => row.id === item.id)) section.rows.push(item);
    }
    for (const [id, failure] of Object.entries(page.errors ?? {})) {
      group(id, failure.marketName).error = errorText(failure.error);
    }
    return [...groups.values()];
  }

  function next(sourceId: string) {
    const section = markets().find((entry) => entry.id === sourceId);
    return { hasMore: !!section?.cursor, loading: !!section?.loading, error: section?.error ?? "" };
  }

  async function more(sourceId: string) {
    if (!current() || tab() !== "market" || loading() || error() || busy()) return;
    const section = markets().find((entry) => entry.id === sourceId);
    if (!section || section.loading || (!section.cursor && !section.error)) return;
    const epoch = generation;
    const update = (patch: Partial<MarketSection>) => {
      if (!current() || epoch !== generation) return;
      markets.update((groups) =>
        groups.map((entry) => (entry.id === sourceId ? { ...entry, ...patch } : entry)),
      );
    };
    update({ loading: true, error: "" });
    try {
      const page = await request("skills/marketPage", {
        query: search().trim(),
        sourceId,
        cursor: section.cursor,
      });
      const failure = page.errors?.[sourceId];
      if (failure) throw new Error(failure.error);
      const rows = new Map(section.rows.map((row) => [row.id, row]));
      for (const item of page.items) {
        if (item.sourceId === sourceId && !rows.has(item.id)) rows.set(item.id, item);
      }
      const cursor = page.next[sourceId];
      update({
        rows: [...rows.values()],
        cursor: cursor !== section.cursor ? cursor : undefined,
        loading: false,
      });
    } catch (cause) {
      update({ error: errorText(cause), loading: false });
    }
  }

  async function refresh(reloadInventory = true, systemOnly = false) {
    clearTimeout(timer);
    const epoch = ++generation;
    const valid = () => current() && epoch === generation;
    loading.set(!systemOnly);
    systemLoading.set(systemOnly);
    if (!systemOnly) systemError.set("");
    error.set("");
    try {
      if (tab() === "market") {
        const [result, names, inventory] = await Promise.all([
          firstMarketPage(),
          namesLoaded ? null : readMarketNames(),
          // A project or host skill may shadow a user installation in the active session.
          reloadInventory || !namesLoaded ? request("skills/list", {}) : null,
        ]);
        if (!valid()) return;
        if (inventory && !busy()) installed.set(inventory);
        if (names && !namesLoaded) {
          marketNames.set(names);
          namesLoaded = true;
        }
        markets.set(result);
      } else if (tab() === "repositories") {
        const skills = await request("skills/list", {});
        if (valid()) installed.set(skills);
      } else {
        const result = await inventory();
        if (!valid()) return;
        installed.set(result.items);
        systemError.set(result.systemError ? errorText(result.systemError) : "");
      }
    } catch (cause) {
      if (valid()) (systemOnly ? systemError : error).set(errorText(cause));
    } finally {
      if (valid()) {
        loading.set(false);
        systemLoading.set(false);
      }
    }
  }

  function retrySystem() {
    if (!current() || tab() !== "installed" || busy() || loading() || systemLoading()) return;
    return refresh(true, true);
  }

  function select(next: SkillsTab) {
    if (busy() || tab() === next || (!local && next !== "installed")) return;
    tab.set(next);
    actionError.set("");
    void refresh();
  }

  function changeSearch(value: string) {
    query.update((old) => ({ ...old, [tab()]: value }));
    if (tab() !== "market") return;
    clearTimeout(timer);
    ++generation;
    loading.set(true);
    error.set("");
    timer = setTimeout(() => void refresh(false), 280);
  }

  async function run(key: string, task: () => Promise<void>) {
    if (!current() || busy()) return false;
    busy.set(key);
    actionError.set("");
    try {
      await task();
      return current();
    } catch (cause) {
      if (current()) actionError.set(errorText(cause));
      return false;
    } finally {
      if (current()) busy.set("");
    }
  }

  async function modify(
    key: string,
    task: () => Promise<InstalledSkill | InstalledSkill[] | { ok: true }>,
    marketItem?: MarketSkill,
  ) {
    return run(key, async () => {
      const result = await task();
      if (marketItem && "name" in result) {
        const names = { ...marketNames(), [marketItem.id]: result.name };
        if (current()) marketNames.set(names);
        await Storage.setItem(namesKey, JSON.stringify(names)).catch(() => {});
      }
      if (skillsScope(store) !== scope) return;
      // Refresh slash commands even if the library has since been closed.
      store.readCatalog(true);
      if (!current()) return;
      if (tab() !== "market") await refresh();
      else if ("name" in result)
        installed.update((old) => [...old.filter((skill) => skill.name !== result.name), result]);
    });
  }

  function importRepository(url: string) {
    return modify("repository", async () => {
      const requestId = crypto.randomUUID();
      let finished = false;
      importProgress.set({ stage: "pending", completed: 0 });
      async function poll() {
        if (finished || !current()) return;
        try {
          const info = await request("skills/importProgress", { requestId });
          if (finished || !current() || !info) return;
          importProgress.set(info);
          if (info.stage === "done" || info.stage === "failed") return;
        } catch (cause) {
          // Older hosts can complete the import without reporting progress.
          if (unsupported(cause, "skills/importProgress")) return;
        }
        if (!finished && current()) progressTimer = setTimeout(poll, 300);
      }
      progressTimer = setTimeout(poll, 300);
      try {
        const items = await request("skills/importRepository", { url, requestId });
        if (current()) importProgress.set({ stage: "done", completed: items.length });
        return items;
      } finally {
        finished = true;
        clearTimeout(progressTimer);
      }
    });
  }

  const canToggle = (item: InstalledSkill) => local && (item.toggleable ?? item.manageable);
  function updateSkill(item: InstalledSkill, action: "enable" | "disable" | "remove") {
    const allowed = action === "remove" ? local && item.manageable : canToggle(item);
    if (!allowed) throw new Error(t("技能不可管理", "Skill cannot be managed"));
    const { name, path } = item;
    return action === "remove"
      ? request("skills/remove", { name, path })
      : request("skills/toggle", { name, path, enabled: action === "enable" });
  }

  async function bulk(items: InstalledSkill[], action: "enable" | "disable" | "remove") {
    const selected = [...new Set(items)];
    const failed: InstalledSkill[] = [];
    const completed = await modify("bulk", async () => {
      const errors: string[] = [];
      for (const item of selected) {
        if (!current()) break;
        try {
          await updateSkill(item, action);
        } catch (cause) {
          failed.push(item);
          errors.push(item.name + " · " + errorText(cause));
        }
      }
      if (current() && errors.length) actionError.set(errors.join("\n"));
      return { ok: true };
    });
    return completed ? failed : selected;
  }

  function saveSources(sources: SkillSource[]) {
    return run("sources", async () => {
      const values = sources.map((item) => ({
        ...item,
        name: item.name.trim(),
        url: item.url.trim(),
      }));
      if (values.some((source) => !source.name || !/^https:\/\/[^/\s]+/i.test(source.url))) {
        throw new Error(t("请填写来源名称和 HTTPS 地址", "Enter a source name and an HTTPS URL"));
      }
      await request("skills/saveSources", { sources: values });
      if (current()) void refresh();
    });
  }

  void refresh();
  return {
    tab,
    select,
    installed,
    rows,
    personal,
    system,
    systemError,
    systemLoading,
    retrySystem,
    repositories,
    markets,
    next,
    more,
    search,
    isInstalled,
    errorText,
    changeSearch,
    loading,
    error,
    busy,
    actionError,
    current,
    local,
    refresh,
    canToggle,
    bulk,
    saveSources,
    importRepository,
    importProgress,
    removeRepository: (url: string, names: string[]) =>
      modify("removeRepository", () => request("skills/removeRepository", { url, names })),
    detail: (name: string) =>
      request("skills/detail", tab() === "repositories" ? { name } : { ...params, name }),
    marketDetail: (id: string) => request("skills/marketDetail", { id }),
    sources: () => request("skills/sources", {}),
    install: (item: MarketSkill) =>
      modify(item.id, () => request("skills/install", { id: item.id }), item),
    importFolder: (path: string) => modify("import", () => request("skills/import", { path })),
    toggle: (item: InstalledSkill, enabled: boolean) =>
      modify(item.name, () => updateSkill(item, enabled ? "enable" : "disable")),
    remove: (item: InstalledSkill) => modify(item.name, () => updateSkill(item, "remove")),
  };
}

export type SkillsState = ReturnType<typeof createSkills>;

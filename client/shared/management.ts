import { computed, effect, signal } from "nsh";
import type { connectBridge } from "./bridge";
import type { RuntimeStatus } from "./contracts/models";
import type { Bundle, McpDraft, McpField, McpImport, McpImportResult, McpList, McpServer,
  McpSource, McpStatus, PluginResult, PluginRow, Task, TaskHistory, TaskSave } from "./contracts/management";

export type Manager = "schedules" | "plugins" | "market" | "mcp";
export const taskTitle = (task: Task) => task.title?.trim() || task.prompt.split("\n")[0].trim();
export const taskActive = (task: Task) => task.target ? task.status === "active" : task.status !== "inactive";
export const taskRule = (task: Task) => [task.kind, task.expression, task.time, task.weekdays?.join(","),
  task.everySeconds && `${task.everySeconds}s`, task.timeZone, task.scheduledAt].filter(Boolean).join(" · ");
export const taskKey = (task: Task) => `${task.target ? "" : task.sessionId}:${task.id}`;

function local(text: string | Record<string, string> | undefined, lang: string) {
  return typeof text === "string" ? text : text?.[lang] ?? text?.[lang.split("-")[0]] ?? text?.en ?? text?.zh;
}
export const bundleTitle = (b: Bundle, lang: string) => local(b.meta?.title, lang) || b.name;
export const bundleSummary = (b: Bundle, lang: string) => local(b.meta?.description, lang) || b.description || "";
const experimental = ["@deepseek-ai/dsh-experimental-auto-review", "@deepseek-ai/dsh-experimental-session-search",
  "@deepseek-ai/dsh-experimental-tool-worktree", "@deepseek-ai/dsh-timeline"];
export function tuiGroup(b: Bundle) {
  if (b.installed && !b.name.startsWith("@deepseek-ai/") && b.name !== "@deepseek-harness-tui/dsh-tui") return "extra";
  return !b.installed && b.optional && experimental.includes(b.name) ? "experimental" : "base";
}
export function tuiBundles(bundles: Bundle[]) {
  const group = (kind: string) => bundles.filter(b => tuiGroup(b) === kind);
  return [...group("extra"), ...group("experimental").sort((a, b) => experimental.indexOf(a.name) - experimental.indexOf(b.name)), ...group("base")];
}

// Keep credential references, not their resolved values, on a round trip.
export function mcpDraft(server?: McpServer): McpDraft {
  const raw = server?.raw;
  const headers = { ...raw?.headers };
  const auth = Object.keys(headers).find(k => k.toLowerCase() === "authorization");
  const tokenRef = auth && /^Bearer \$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(headers[auth])?.[1];
  if (auth && tokenRef) delete headers[auth];
  const rows = (fields: Record<string, string> = {}): McpField[] => Object.entries(fields).map(([key, value]) => {
    const ref = /^\$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value)?.[1];
    return ref ? { key, value: "", ref, secret: true } : { key, value, secret: false };
  });
  return { name: server?.name ?? "", transport: raw?.transport === "stdio" ? "stdio" : "streamable-http",
    url: raw?.url ?? "", headers: rows(headers), command: raw?.command ?? "", args: raw?.args ?? [],
    env: rows(raw?.env), cwd: raw?.cwd ?? "", auth: tokenRef ? "token" : raw?.oauth ? "oauth" : "none",
    token: "", tokenRef, clientId: raw?.oauth?.clientId ?? "", scope: raw?.oauth?.scope ?? "" };
}

export function createManagement(bridge: ReturnType<typeof connectBridge>) {
  const { requestAsync, callAsync, showNotice } = bridge;
  const tasks = signal<Task[]>([]), bundles = signal<Bundle[]>([]), plugins = signal<PluginRow[]>([]), market = signal<Bundle[]>([]);
  const servers = signal<McpServer[]>([]), status = signal<McpStatus[]>([]);
  const revision = signal<string | null>(null);
  const errors = signal<Partial<Record<Manager, string>>>({});
  const loading = signal<Partial<Record<Manager, boolean>>>({});
  const pending = signal<Record<string, boolean>>({});
  const installLine = signal("");
  const installError = signal("");
  const busy = (key: string) => !!pending()[key];
  async function track<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
    if (pending()[key]) return undefined;
    pending.update(old => ({ ...old, [key]: true }));
    try { return await fn(); }
    finally { pending.update(old => { const next = { ...old }; delete next[key]; return next; }); }
  }
  // Multiple views of the same history page should await the same result.
  const historyRequests = new Map<string, Promise<TaskHistory | null>>();
  function history(task: Task, before?: string) {
    const key = JSON.stringify([taskKey(task), before]);
    const existing = historyRequests.get(key);
    if (existing) return existing;
    const request = callAsync<TaskHistory>("schedules/history", { task, before })
      .finally(() => historyRequests.delete(key));
    historyRequests.set(key, request);
    return request;
  }
  const seq: Partial<Record<Manager, number>> = {};
  let lang: string = bridge.snapshot.settings.lang;
  const t = (zh: string, en: string) => lang === "zh-CN" ? zh : en;

  async function refresh(scope: Manager, connected = true) {
    const token = (seq[scope] ?? 0) + 1;
    seq[scope] = token;
    const current = () => seq[scope] === token;
    loading.update(old => ({ ...old, [scope]: true }));
    let message = "";
    try {
      if (!connected) throw new Error(t("DSH 尚未连接", "DSH is not connected"));
      switch (scope) {
        case "schedules": {
          const rows = await bridge.requestAsync<Task[]>("schedules/list");
          if (!current()) return;
          tasks.set(rows.filter(row => row.id && (row.target
            ? ["new_once", "new", "session"].includes(row.target.kind) : row.sessionId)));
          break;
        }
        case "plugins": {
          const [bundleRows, pluginRows] = await Promise.all([
            bridge.requestAsync<Bundle[]>("plugins/bundles"),
            bridge.callAsync<PluginRow[]>("plugins/list"),
          ]);
          if (!current()) return;
          bundles.set(bundleRows.filter(b => b.availability !== "missing" || b.installed));
          plugins.set(pluginRows ?? []);
          break;
        }
        case "market": {
          const rows = await bridge.requestAsync<Bundle[]>("plugins/market");
          if (!current()) return;
          market.set(rows);
          break;
        }
        case "mcp": {
          const [statusRows, list] = await Promise.all([
            bridge.callAsync<McpStatus[]>("mcp/status"),
            bridge.requestAsync<McpList>("mcp/list"),
          ]);
          if (!current()) return;
          status.set(statusRows ?? []);
          if (!list) throw new Error(t("暂时无法读取 MCP 配置。请检查 DSH 版本和连接后刷新。", "Cannot read MCP settings. Check the DSH version and connection, then refresh."));
          if (!list.available) throw new Error(t("当前配置不支持自定义 MCP 服务", "This profile cannot store custom MCP servers"));
          revision.set(list.revision); servers.set(list.servers);
          break;
        }
      }
    } catch (e) {
      if (!current()) return;
      message = e instanceof Error ? e.message : String(e);
      if (scope === "schedules") tasks.set([]);
      if (scope === "market") market.set([]);
      if (scope === "plugins") { bundles.set([]); plugins.set([]); }
      if (scope === "mcp") { revision.set(null); servers.set([]); if (!connected) status.set([]); }
    } finally {
      if (current()) loading.update(old => ({ ...old, [scope]: false }));
    }
    if (current()) errors.update(old => ({ ...old, [scope]: message }));
  }
  function observe(store: { runtime: () => RuntimeStatus; settings: () => { lang: string } }, scope: () => Manager | null) {
    const target = computed(() => {
      const { profile, dshPid, connected } = store.runtime();
      return { scope: scope(), profile, dshPid, connected, lang: store.settings().lang };
    }, { equals: (a, b) => a.scope === b.scope && a.profile === b.profile && a.dshPid === b.dshPid
      && a.connected === b.connected && a.lang === b.lang });
    effect(() => {
      const next = target(), current = next.scope;
      lang = next.lang;
      if (!current) return;
      let cancelled = false;
      const prior = seq[current];
      let token: number | undefined;
      queueMicrotask(() => {
        if (cancelled || seq[current] !== prior) return;
        void refresh(current, next.connected);
        token = seq[current];
      });
      return () => {
        cancelled = true;
        if (token === undefined || seq[current] !== token) return;
        const invalidated = seq[current] = token + 1;
        queueMicrotask(() => {
          if (seq[current] === invalidated && loading()[current]) loading.update(old => ({ ...old, [current]: false }));
        });
      };
    });
  }
  async function write(scope: Manager, action: string, change: () => Promise<void>, key = action) {
    const ok = await track(key, async () => {
      try { await change(); }
      catch (error) { showNotice(action, error instanceof Error ? error.message : String(error), "error"); return false; }
      await refresh(scope);
      return true;
    });
    return ok ?? false;
  }
  async function pluginChange(action: "plugins/install" | "plugins/toggle" | "plugins/toggleBundle" | "plugins/remove", args: Record<string, unknown>, busyKey?: string) {
    const key = busyKey ?? String(args.name ?? args.spec ?? args.id ?? action);
    const ok = await track(key, async () => {
      const result = await callAsync<PluginResult>(action, args);
      if (!result) return false;
      const applied = result.application === "applied", failed = result.application === "failed";
      const detail = [result.application, result.restartReason, result.error?.code, result.error?.diagnostic,
        result.pendingBuilds?.length && `pendingBuilds: ${result.pendingBuilds.join(", ")}`, ...result.warnings ?? []].filter(Boolean).join(" · ");
      if (!applied || result.warnings?.length || result.pendingBuilds?.length) showNotice(action, detail, failed ? "error" : "warning");
      void refresh("plugins");
      if (action === "plugins/install" || action === "plugins/remove") void refresh("market");
      return applied || result.application === "restart-required" || result.application === "overridden";
    });
    return ok ?? false;
  }
  async function deleteTask(task: Task) {
    let deleted = false;
    await write("schedules", "schedules/delete", async () => {
      deleted = await requestAsync<boolean>("schedules/delete", { task });
      if (!deleted) showNotice(taskTitle(task), t("任务已经不存在", "Task no longer exists"), "warning");
    }, "task:" + taskKey(task));
    return deleted;
  }
  async function importServers(items: McpImport[]) {
    const picks = items.filter(i => !i.blocked).map(({ id, digest }) => ({ id, digest }));
    if (!picks.length) return null;
    const results = await track("mcp:import", () => callAsync<McpImportResult[]>("mcp/importDetected", { picks }));
    if (results) void refresh("mcp");
    return results ?? null;
  }
  async function installPlugin(spec: string, busyKey?: string): Promise<boolean> {
    const clean = spec.trim();
    if (!clean) return false;
    const key = busyKey ?? clean;
    installError.set("");
    installLine.set(clean);
    const timer = setInterval(() => {
      void bridge.requestAsync<{ spec: string; running: boolean; line: string; error?: string | null }>("plugins/installProgress")
        .then(p => {
          if (p && p.line && (!p.spec || p.spec === clean)) installLine.set(p.line);
        }, () => {});
    }, 150);
    const ok = await track(key, async () => {
      try {
        const result = await bridge.requestAsync<PluginResult>("plugins/install", { spec: clean });
        if (!result) {
          installError.set(t("安装失败，请重试。", "Installation failed. Please retry."));
          return false;
        }
        if (result.application === "failed") {
          installError.set(result.error?.diagnostic || result.error?.code || t("安装失败，请重试。", "Installation failed. Please retry."));
          return false;
        }
        installError.set("");
        installLine.set("");
        void refresh("plugins");
        void refresh("market");
        return result.application === "applied" || result.application === "restart-required" || result.application === "overridden";
      } catch (e) {
        installError.set(e instanceof Error ? e.message : String(e));
        return false;
      }
    });
    clearInterval(timer);
    return ok ?? false;
  }
  return { tasks, bundles, plugins, market, servers, revision, status, errors, loading, busy, refresh, observe, pluginChange,
    installLine, installError, clearInstallState: () => { installLine.set(""); installError.set(""); }, installPlugin,
    saveTask: (args: TaskSave) => write("schedules", "schedules/save", async () => { await requestAsync("schedules/save", args); }),
    runTask: (task: Task) => write("schedules", "schedules/run", async () => { await requestAsync("schedules/run", { task }); }, "task-run:" + taskKey(task)), deleteTask,
    clearEndedTasks: () => write("schedules", "schedules/deleteInactive", async () => { await requestAsync("schedules/deleteInactive"); }, "schedules:clearEnded"),
    history,
    saveServer: (draft: McpDraft, revision: string, id?: string) => write("mcp", "mcp/save", async () => { await requestAsync("mcp/save", { draft, revision, id }); }),
    toggleServer: (id: string, enabled: boolean, revision: string) => write("mcp", "mcp/toggle", async () => { await requestAsync("mcp/toggle", { id, enabled, revision }); }, "mcp:" + id),
    deleteServer: (id: string, revision: string) => write("mcp", "mcp/delete", async () => { await requestAsync("mcp/delete", { id, revision }); }, "mcp:" + id),
    restartServer: (name: string) => write("mcp", "mcp/restart", async () => { await requestAsync("mcp/restart", { name }); }, "mcp-restart:" + name),
    scanImports: () => track("mcp:scan", () => callAsync<McpSource[]>("mcp/scanImports")).then(r => r ?? null), importServers };
}

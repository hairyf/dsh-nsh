import { effect, signal, untracked } from "nsh";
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
  const { request, showNotice } = bridge;
  const tasks = signal<Task[]>([]), bundles = signal<Bundle[]>([]), plugins = signal<PluginRow[]>([]), market = signal<Bundle[]>([]);
  const servers = signal<McpServer[]>([]), status = signal<McpStatus[]>([]);
  const revision = signal<string | null>(null);
  const errors = signal<Partial<Record<Manager, string>>>({});
  let lang: string = bridge.snapshot.settings.lang;
  const t = (zh: string, en: string) => lang === "zh-CN" ? zh : en;

  function refresh(scope: Manager, connected = true) {
    let message = "";
    try {
      if (!connected) throw new Error(t("DSH 尚未连接", "DSH is not connected"));
      switch (scope) {
        case "schedules": tasks.set(request<Task[]>("schedules/list").filter(row => row.id && (row.target
          ? ["new_once", "new", "session"].includes(row.target.kind) : row.sessionId))); break;
        case "plugins": {
          bundles.set(request<Bundle[]>("plugins/bundles").filter(b => b.availability !== "missing" || b.installed));
          plugins.set(bridge.call<PluginRow[]>("plugins/list") ?? []); break;
        }
        case "market": market.set(request<Bundle[]>("plugins/market")); break;
        case "mcp": {
          status.set(bridge.call<McpStatus[]>("mcp/status") ?? []);
          const list = request<McpList>("mcp/list");
          if (!list) throw new Error(t("主机未提供自定义 MCP 连接器", "Host does not expose custom MCP connectors"));
          if (!list.available) throw new Error(t("当前配置不支持自定义 MCP 服务", "This profile cannot store custom MCP servers"));
          revision.set(list.revision); servers.set(list.servers); break;
        }
      }
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
      if (scope === "schedules") tasks.set([]);
      if (scope === "market") market.set([]);
      if (scope === "plugins") { bundles.set([]); plugins.set([]); }
      if (scope === "mcp") { revision.set(null); servers.set([]); if (!connected) status.set([]); }
    }
    errors.update(old => ({ ...old, [scope]: message }));
  }
  function observe(store: { runtime: () => RuntimeStatus; settings: () => { lang: string } }, scope: () => Manager | null) {
    let previous = "";
    effect(() => {
      const current = scope(), runtime = store.runtime();
      lang = store.settings().lang;
      const key = `${current}:${runtime.profile}:${runtime.dshPid}:${runtime.connected}:${lang}`;
      if (current && previous !== key) untracked(() => refresh(current, runtime.connected));
      previous = key;
    });
  }
  function write(scope: Manager, action: string, change: () => void) {
    try { change(); }
    catch (error) { showNotice(action, error instanceof Error ? error.message : String(error), "error"); return false; }
    refresh(scope);
    return true;
  }
  function pluginChange(action: "plugins/install" | "plugins/toggle" | "plugins/toggleBundle" | "plugins/remove", args: Record<string, unknown>) {
    const result = bridge.call<PluginResult>(action, args);
    if (!result) return false;
    const applied = result.application === "applied", failed = result.application === "failed";
    const detail = [result.application, result.restartReason, result.error?.code, result.error?.diagnostic,
      result.pendingBuilds?.length && `pendingBuilds: ${result.pendingBuilds.join(", ")}`, ...result.warnings ?? []].filter(Boolean).join(" · ");
    if (!applied || result.warnings?.length || result.pendingBuilds?.length) showNotice(action, detail, failed ? "error" : "warning");
    refresh("plugins");
    if (action === "plugins/install") refresh("market");
    return applied || result.application === "restart-required" || result.application === "overridden";
  }
  function deleteTask(task: Task) {
    let deleted = false;
    write("schedules", "schedules/delete", () => {
      deleted = request<boolean>("schedules/delete", { task });
      if (!deleted) showNotice(taskTitle(task), t("任务已经不存在", "Task no longer exists"), "warning");
    });
    return deleted;
  }
  function importServers(items: McpImport[]) {
    const picks = items.filter(i => !i.blocked).map(({ id, digest }) => ({ id, digest }));
    if (!picks.length) return null;
    const results = bridge.call<McpImportResult[]>("mcp/importDetected", { picks });
    if (results) refresh("mcp");
    return results;
  }
  return { tasks, bundles, plugins, market, servers, revision, status, errors, refresh, observe, pluginChange,
    saveTask: (args: TaskSave) => write("schedules", "schedules/save", () => request("schedules/save", args)),
    runTask: (task: Task) => write("schedules", "schedules/run", () => request("schedules/run", { task })), deleteTask,
    history: (task: Task, before?: string) => bridge.call<TaskHistory>("schedules/history", { task, before }),
    saveServer: (draft: McpDraft, revision: string, id?: string) => write("mcp", "mcp/save", () => request("mcp/save", { draft, revision, id })),
    toggleServer: (id: string, enabled: boolean, revision: string) => write("mcp", "mcp/toggle", () => request("mcp/toggle", { id, enabled, revision })),
    deleteServer: (id: string, revision: string) => write("mcp", "mcp/delete", () => request("mcp/delete", { id, revision })),
    restartServer: (name: string) => write("mcp", "mcp/restart", () => request("mcp/restart", { name })),
    scanImports: () => bridge.call<McpSource[]>("mcp/scanImports"), importServers };
}

import { cleanup, computed, effect, linkedSignal } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import type {
  McpDraft,
  McpField,
  McpImport,
  McpImportResult,
  McpList,
  McpServer,
  McpSource,
  McpStatus,
} from "../../../../client/shared/contracts/management";

// Keep credential references, not their resolved values, on a round trip.
export function mcpDraft(server?: McpServer): McpDraft {
  const raw = server?.raw;
  const headers = { ...raw?.headers };
  const auth = Object.keys(headers).find((k) => k.toLowerCase() === "authorization");
  const tokenRef =
    auth && /^Bearer \$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(headers[auth])?.[1];
  if (auth && tokenRef) delete headers[auth];
  const rows = (fields: Record<string, string> = {}): McpField[] =>
    Object.entries(fields).map(([key, value]) => {
      const ref = /^\$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value)?.[1];
      return ref ? { key, value: "", ref, secret: true } : { key, value, secret: false };
    });
  return {
    name: server?.name ?? "",
    transport: raw?.transport === "stdio" ? "stdio" : "streamable-http",
    url: raw?.url ?? "",
    headers: rows(headers),
    command: raw?.command ?? "",
    args: raw?.args ?? [],
    env: rows(raw?.env),
    cwd: raw?.cwd ?? "",
    auth: tokenRef ? "token" : raw?.oauth ? "oauth" : "none",
    token: "",
    tokenRef,
    clientId: raw?.oauth?.clientId ?? "",
    scope: raw?.oauth?.scope ?? "",
  };
}

interface Inventory {
  revision: string | null;
  servers: McpServer[];
  status: McpStatus[];
  error: string;
  loading: boolean;
}

export function createMcpManager(store: DshStore) {
  const owner = computed(() => {
    const { profile, dshPid, dshVersion, connected } = store.runtime();
    return JSON.stringify([
      store.deviceScope(),
      profile,
      dshPid,
      dshVersion,
      connected,
      store.settings().lang,
    ]);
  });
  const inventory = linkedSignal((): Inventory => {
    owner();
    return { revision: null, servers: [], status: [], error: "", loading: true };
  });
  const pending = linkedSignal(() => {
    owner();
    return new Set<string>();
  });
  const busy = (key: string) => pending().has(key);
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  let disposed = false;
  let generation = 0;
  let read = 0;
  cleanup(() => {
    disposed = true;
  });

  async function refresh() {
    if (disposed) return;
    const scope = owner();
    const ticket = ++read;
    const current = () => !disposed && read === ticket && scope === owner();
    inventory.update((previous) => ({ ...previous, loading: true, error: "" }));
    let status: McpStatus[] = [];
    try {
      if (!store.runtime().connected) throw Error(t("DSH 尚未连接", "DSH is not connected"));
      const [rows, list] = await Promise.all([
        store.requestAsync<McpStatus[] | null>("mcp/status").catch((error) => {
          if (current())
            store.showNotice(
              "mcp/status",
              error instanceof Error ? error.message : String(error),
              "error",
            );
          return null;
        }),
        store.requestAsync<McpList>("mcp/list"),
      ]);
      if (!current()) return;
      status = rows ?? [];
      if (!list)
        throw Error(
          t(
            "暂时无法读取 MCP 配置。请检查 DSH 版本和连接后刷新。",
            "Cannot read MCP settings. Check the DSH version and connection, then refresh.",
          ),
        );
      if (!list.available)
        throw Error(
          t("当前配置不支持自定义 MCP 服务", "This profile cannot store custom MCP servers"),
        );
      inventory.set({
        revision: list.revision,
        servers: list.servers,
        status,
        loading: false,
        error: "",
      });
    } catch (error) {
      if (!current()) return;
      inventory.set({
        revision: null,
        servers: [],
        status,
        loading: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  effect(() => {
    owner();
    const ticket = read;
    queueMicrotask(() => {
      if (!disposed && ticket === read) void refresh();
    });
    return () => {
      generation++;
      read++;
    };
  });

  async function run<T>(key: string, action: string, request: () => Promise<T>): Promise<T | null> {
    if (disposed || busy(key)) return null;
    const scope = owner();
    const token = generation;
    const current = () => !disposed && generation === token && owner() === scope;
    pending.update((previous) => new Set(previous).add(key));
    try {
      const result = await request();
      if (!current()) return null;
      if (action !== "mcp/scanImports") await refresh();
      return current() ? result : null;
    } catch (error) {
      if (current())
        store.showNotice(action, error instanceof Error ? error.message : String(error), "error");
      return null;
    } finally {
      if (current())
        pending.update((previous) => {
          const next = new Set(previous);
          next.delete(key);
          return next;
        });
    }
  }

  async function write(action: string, args: Record<string, unknown>, key = action) {
    return (
      (await run(key, action, async () => {
        await store.requestAsync(action, args);
        return true;
      })) ?? false
    );
  }

  async function importServers(items: McpImport[]) {
    const picks = items.filter((item) => !item.blocked).map(({ id, digest }) => ({ id, digest }));
    if (!picks.length) return null;
    return run("mcp:import", "mcp/importDetected", () =>
      store.requestAsync<McpImportResult[]>("mcp/importDetected", { picks }),
    );
  }

  return {
    servers: () => inventory().servers,
    revision: () => inventory().revision,
    status: () => inventory().status,
    loading: () => inventory().loading,
    error: () => inventory().error,
    busy,
    refresh,
    saveServer: (draft: McpDraft, revision: string, id?: string) =>
      write("mcp/save", { draft, revision, id }),
    toggleServer: (id: string, enabled: boolean, revision: string) =>
      write("mcp/toggle", { id, enabled, revision }, "mcp:" + id),
    deleteServer: (id: string, revision: string) =>
      write("mcp/delete", { id, revision }, "mcp:" + id),
    restartServer: (name: string) => write("mcp/restart", { name }, "mcp-restart:" + name),
    scanImports: () =>
      run("mcp:scan", "mcp/scanImports", () => store.requestAsync<McpSource[]>("mcp/scanImports")),
    importServers,
  };
}

export type McpManager = ReturnType<typeof createMcpManager>;

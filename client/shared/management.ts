import { batch, computed, effect, signal } from "nsh";
import { builtinPolicy } from "../inject/builtin-policy";
import { extensionManager } from "./extension-manager";
import { local, type PluginComponent, type PluginSettings } from "./plugin-catalog";
import { catalog } from "../registry/catalog";
import { listedPlugins } from "../registry/plugin-list";
import { githubRecovery, normalizeRegistry, offeredRegistries, reviewInstall, type InstallReview } from "./plugin-inspection";
import type { connectBridge } from "./bridge";
import type { RuntimeStatus } from "./contracts/models";
import type {
  Bundle,
  McpDraft,
  McpField,
  McpImport,
  McpImportResult,
  McpList,
  McpServer,
  McpSource,
  McpStatus,
  PluginResult,
  PluginRow,
  PluginUpdate,
  Task,
  TaskHistory,
  TaskSave,
} from "./contracts/management";

export type { PluginUpdate } from "./contracts/management";

export type Manager = "schedules" | "plugins" | "market" | "mcp";
export const taskTitle = (task: Task) => task.title?.trim() || task.prompt.split("\n")[0].trim();
export const taskActive = (task: Task) => task.target ? task.status === "active" : task.status !== "inactive";
export const taskRule = (task: Task) => [task.kind, task.expression, task.time, task.weekdays?.join(","),
  task.everySeconds && `${task.everySeconds}s`, task.timeZone, task.scheduledAt].filter(Boolean).join(" · ");
export const taskKey = (task: Task) => `${task.target ? "" : task.sessionId}:${task.id}`;

export const bundleTitle = (b: Bundle, lang: string) => local(b.meta?.title, lang) || b.name;
export const bundleSummary = (b: Bundle, lang: string) => local(b.meta?.description, lang) || b.description || "";
export function tuiGroup(b: Bundle) {
  if (catalog.adapted(b.name) || b.removable || (b.installed && !b.official)) return "extra";
  return b.optional && !b.readOnlyReason ? "experimental" : "base";
}
export function tuiBundles(bundles: Bundle[], entries: PluginRow[]) {
  const listed = listedPlugins(bundles, entries);
  const group = (kind: string) => listed.filter((b) => tuiGroup(b) === kind);
  return [...group("extra"), ...group("experimental"), ...group("base")];
}

export function componentSwitch(manager: ReturnType<typeof createManagement>, bundle: Bundle, row: PluginComponent) {
  const name = row.moduleName;
  const embedded = catalog.embedded(name) ? manager.bundles().find(b => b.name === name) : undefined;
  const enabled = embedded?.enabled ?? row.enabled;
  const reload =
    !row.entryId &&
    bundle.rows.length === 1 &&
    bundle.installed &&
    !bundle.readOnlyReason &&
    !bundle.error &&
    !bundle.official &&
    !embedded;
  const disabled =
    !bundle.enabled ||
    (!row.entryId && !reload) ||
    !!row.readOnlyReason ||
    !!embedded?.readOnlyReason ||
    !!manager.incompatiblePlugins()[bundle.name] ||
    manager.busy(bundle.name) ||
    manager.busy(name);
  function change(next: boolean) {
    if (disabled || next === enabled) return;
    if (reload) void manager.reloadComponent(bundle.name, row.rowId);
    else if (embedded) void manager.pluginChange("plugins/toggleBundle", { name, enabled: next });
    else void manager.pluginChange("plugins/toggle", { id: row.entryId, enabled: next }, bundle.name);
  }
  return { enabled, disabled, change };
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

export function createManagement(
  bridge: ReturnType<typeof connectBridge>,
  runtime?: () => RuntimeStatus | undefined,
  engineReady = () => true,
  gateway = () => false,
) {
  const { requestAsync, callAsync, showNotice } = bridge;
  const tasks = signal<Task[]>([]), bundles = signal<Bundle[]>([]), plugins = signal<PluginRow[]>([]), market = signal<Bundle[]>([]);
  const servers = signal<McpServer[]>([]), status = signal<McpStatus[]>([]);
  const revision = signal<string | null>(null);
  const errors = signal<Partial<Record<Manager, string>>>({});
  const loading = signal<Partial<Record<Manager, boolean>>>({});
  const pending = signal<Record<string, boolean>>({});
  const installLine = signal("");
  const installError = signal("");
  const mirrorRecovery = signal(false);
  type InstallResult = PluginResult & { failedAt?: string; packageResult?: { kind?: string } };
  const pendingInstall = signal<{
    requestId: string;
    current: () => boolean;
    key: string;
    review: InstallReview;
    result: Promise<boolean>;
    update?: PluginUpdate;
  } | null>(null);
  const incompatiblePlugins = computed<Record<string, boolean>>(() =>
    Object.fromEntries(
      bundles()
        .filter((b) => b.incompatible || b.error?.code === "incompatible-version")
        .map((b) => [b.name, true]),
    ),
  );
  const pluginUpdates = signal<Record<string, PluginUpdate>>({});
  const updateRequiresRestart = signal(false);
  const checked = new Map<string, number>();
  let checking: Promise<void> | undefined;
  let updateScope = "";
  function clearUpdates() {
    checked.clear();
    checking = undefined;
    pluginUpdates.set({});
    updateRequiresRestart.set(false);
  }
  const busy = (key: string) => !!pending()[key];
  async function track<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
    if (pending()[key]) return undefined;
    const epoch = deviceEpoch();
    pending.update(old => ({ ...old, [key]: true }));
    try { return await fn(); }
    finally { if (epoch === deviceEpoch()) pending.update(old => { const next = { ...old }; delete next[key]; return next; }); }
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
  const deviceEpoch = signal(0);
  // Only a read started after engine startup can resolve the initial inventory.
  // Keep the last confirmed inventory through background refreshes and reconnects.
  const pluginDiscovery = signal<"pending" | "ready" | "failed">("pending");
  function resetDevice() {
    for (const scope of ["plugins", "market", "schedules", "mcp"] as const) seq[scope] = (seq[scope] ?? 0) + 1;
    pluginDiscovery.set("pending");
    clearUpdates();
    bundles.set([]); plugins.set([]); market.set([]); tasks.set([]);
    revision.set(null); servers.set([]); status.set([]); errors.set({}); loading.set({});
    pendingInstall.set(null); mirrorRecovery.set(false);
    installLine.set(""); installError.set("");
    deviceEpoch.update(n => n + 1);
    pending.set({});
  }
  let lang: string = bridge.snapshot.settings.lang;
  const t = (zh: string, en: string) => lang === "zh-CN" ? zh : en;
  const localExtensions = extensionManager(bridge, installScope, () => lang === "zh-CN");

  function describeSettings() {
    return requestAsync<PluginSettings>("dsh/rpc", { method: "settings/describe", args: {} });
  }
  async function readPlugins(background = false) {
    const options = background && gateway() ? { background: true } : {};
    const [rows, entries] = await Promise.all([
      requestAsync<Bundle[]>("plugins/bundles", options),
      requestAsync<PluginRow[]>("plugins/list", options),
    ]);
    if (!Array.isArray(rows) || !Array.isArray(entries)) throw new Error(t("插件列表不可用", "Plugin list unavailable"));
    const settings = catalog.needsSettings(entries) ? await describeSettings().catch(() => undefined) : undefined;
    const present = rows.filter(b => b.availability !== "missing" || b.installed);
    return { rows: catalog.inventory(present, entries, settings), entries };
  }
  function publishPlugins({ rows, entries }: Awaited<ReturnType<typeof readPlugins>>, discover: boolean) {
    batch(() => {
      bundles.set(rows);
      plugins.set(entries);
      void checkPluginUpdates();
      if (discover) pluginDiscovery.set("ready");
    });
  }
  // One observer per store, shared by the shell and any open management views.
  // An external patch can change a component without changing the Host PID.
  function watchPlugins(foreground = () => true) {
    const owner = computed(() => {
      if (!engineReady() || !foreground()) return "";
      const status = runtime?.();
      return JSON.stringify([deviceEpoch(), status?.profile, status?.dshPid, status?.dshVersion]);
    });
    effect(() => {
      const source = owner();
      if (!source) return;
      const live = () => owner() === source;
      let cancelled = false;
      let timer: ReturnType<typeof setTimeout>;
      const poll = async () => {
        if (cancelled || !live()) return;
        const token = seq.plugins;
        try {
          if (loading().plugins || Object.keys(pending()).length) return;
          const snapshot = await readPlugins(true);
          if (cancelled || !live() || token !== seq.plugins || Object.keys(pending()).length) return;
          if (pluginDiscovery() !== "ready" || JSON.stringify(snapshot.entries) !== JSON.stringify(plugins()) || JSON.stringify(snapshot.rows) !== JSON.stringify(bundles())) {
            publishPlugins(snapshot, true);
          }
          if (errors().plugins) errors.update(old => ({ ...old, plugins: "" }));
        } catch {
          // Keep the last confirmed snapshot through a transient disconnect.
        } finally {
          if (!cancelled && live()) timer = setTimeout(poll, gateway() ? 30000 : 8000);
        }
      };
      timer = setTimeout(poll, gateway() ? 30000 : 8000);
      return () => { cancelled = true; clearTimeout(timer); };
    });
  }
  function pluginGuard() {
    const epoch = deviceEpoch(), source = runtime?.();
    return () => {
      const now = runtime?.();
      return (
        epoch === deviceEpoch() &&
        (!runtime ||
          (!!now &&
            !!source &&
            now.profile === source.profile &&
            now.dshPid === source.dshPid &&
            now.dshVersion === source.dshVersion))
      );
    };
  }
  function checkPluginUpdates(): Promise<void> {
    const source = runtime?.();
    const scope = JSON.stringify([
      deviceEpoch(),
      source?.profile,
      source?.dshPid,
      source?.dshVersion,
    ]);
    if (scope !== updateScope) {
      clearUpdates();
      updateScope = scope;
    }
    const targets = bundles().filter(
      (b) => b.installed && b.update === "registry" && b.version && !b.readOnlyReason,
    );
    const valid = (name: string, version: string) =>
      targets.some((b) => b.name === name && b.version === version) ||
      // A Host may briefly lose the package link during a failed update.
      // Keep the reviewed offer until a resolved version or removal supersedes it.
      bundles().some((b) => b.name === name && b.installed && !b.readOnlyReason &&
        b.availability === "missing" && (!b.version || b.version === version));
    pluginUpdates.update((old) =>
      Object.fromEntries(Object.entries(old).filter(([name, item]) => valid(name, item.current))),
    );
    const keys = new Set(targets.map((b) => b.name + "@" + b.version));
    for (const key of checked.keys()) if (!keys.has(key)) checked.delete(key);
    if (checking) return checking;
    const live = pluginGuard();
    // Each Host lookup may itself spawn several pnpm processes. Run one at
    // a time and consult the latest inventory between requests.
    const scan = async () => {
      while (live() && checking === job) {
        const target = bundles().find(
          (b) =>
            b.installed &&
            b.update === "registry" &&
            b.version &&
            !b.readOnlyReason &&
            (checked.get(b.name + "@" + b.version) ?? 0) <= Date.now() &&
            pendingInstall()?.update?.name !== b.name,
        );
        if (!target?.version) break;
        const { name, version: current } = target;
        const key = name + "@" + current;
        try {
          const update = await requestAsync<PluginUpdate | null>("plugins/checkUpdate", {
            name,
            current,
          });
          if (!live() || checking !== job) return;
          if (
            !bundles().some(
              (b) =>
                b.installed && b.update === "registry" && b.name === name && b.version === current,
            )
          )
            continue;
          checked.set(key, Date.now() + 30 * 60_000);
          if (pendingInstall()?.update?.name === name) continue;
          pluginUpdates.update((old) => {
            const next = { ...old };
            if (
              update?.name === name &&
              update.current === current &&
              update.version &&
              update.engine
            )
              next[name] = update;
            else delete next[name];
            return next;
          });
        } catch {
          if (live() && checking === job) checked.set(key, Date.now() + 60_000);
        }
      }
    };
    const job = Promise.resolve()
      .then(scan)
      .finally(() => {
        if (checking === job) checking = undefined;
      });
    checking = job;
    return job;
  }
  function pluginRelease(update: PluginUpdate) {
    return requestAsync<string>("plugins/release", update);
  }
  async function updatePlugin(update: PluginUpdate) {
    const offered = pluginUpdates()[update.name];
    if (
      !offered ||
      offered.version !== update.version ||
      offered.current !== update.current ||
      offered.engine !== update.engine
    )
      return false;
    const spec = offered.name + "@" + offered.version;
    return installPlugin(
      {
        spec,
        identity: spec,
        kind: "registry",
        bundle: true,
        fromCatalog: false,
        current: installScope(),
      },
      offered.name,
      offered,
    );
  }
  async function refresh(scope: Manager, connected = true, background = false) {
    const token = (seq[scope] ?? 0) + 1;
    seq[scope] = token;
    const current = () => seq[scope] === token;
    const discover = scope === "plugins" && connected && engineReady();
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
          const live = pluginGuard();
          const snapshot = await readPlugins(background);
          if (!current() || !live()) return;
          publishPlugins(snapshot, discover);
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
      if (scope === "plugins" && !message) message = t("插件列表不可用", "Plugin list unavailable");
      if (scope === "schedules") tasks.set([]);
      if (scope === "market") market.set([]);
      if (scope === "plugins" && !connected) {
        bundles.set([]);
        plugins.set([]);
        clearUpdates();
      }
      if (scope === "mcp") {
        revision.set(null);
        servers.set([]);
        if (!connected) status.set([]);
      }
    } finally {
      // A finished read is only authoritative when it also succeeded. Never expose
      // loading=false with the preceding result's error to pending deep links.
      if (current()) batch(() => {
        if (discover && message && pluginDiscovery() === "pending") pluginDiscovery.set("failed");
        errors.update(old => ({ ...old, [scope]: message }));
        loading.update(old => ({ ...old, [scope]: false }));
      });
    }
  }
  function observe(
    store: { runtime: () => RuntimeStatus; settings: () => { lang: string } },
    scope: () => Manager | null,
    background = false,
  ) {
    const target = computed(
      () => {
        const { profile, dshPid, dshVersion, connected } = store.runtime();
        return {
          epoch: deviceEpoch(),
          scope: scope(),
          profile,
          dshPid,
          dshVersion,
          connected,
          lang: store.settings().lang,
        };
      },
      {
        equals: (a, b) =>
          a.epoch === b.epoch &&
          a.scope === b.scope &&
          a.profile === b.profile &&
          a.dshPid === b.dshPid &&
          a.connected === b.connected &&
          a.dshVersion === b.dshVersion &&
          a.lang === b.lang,
      },
    );
    effect(() => {
      const next = target(), current = next.scope;
      lang = next.lang;
      if (!current) return;
      let cancelled = false;
      const prior = seq[current];
      let token: number | undefined;
      queueMicrotask(() => {
        if (cancelled || seq[current] !== prior) return;
        void refresh(current, next.connected, background);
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
  async function pluginChange(action: "plugins/install" | "plugins/toggle" | "plugins/toggleBundle" | "plugins/remove", args: Record<string, unknown>, busyKey?: string): Promise<boolean> {
    const key = busyKey ?? String(args.name ?? args.spec ?? args.id ?? action);
    if (
      args.enabled === true &&
      (action === "plugins/toggleBundle" || action === "plugins/toggle")
    ) {
      const name =
        action === "plugins/toggleBundle"
          ? String(args.name)
          : (bundles().find((b) => b.rows?.some((row) => row.entryId === args.id))?.name ?? key);
      if (incompatiblePlugins()[name] === true) {
        showNotice(
          name,
          t("此版本与当前 DSH 不兼容", "This version is incompatible with the current DSH runtime"),
          "warning",
        );
        return false;
      }
    }
    if (action === "plugins/toggleBundle" && typeof args.enabled === "boolean" && catalog.embedded(key)) {
      return toggleEmbedded(key, args.enabled);
    }
    const ok = await track(key, async () => {
      const live = pluginGuard();
      if (!live()) return false;
      let result: PluginResult;
      try { result = await requestAsync<PluginResult>(action, args); }
      catch (error) {
        if (!live()) return false;
        const message = error instanceof Error ? error.message : String(error);
        const method = action === "plugins/toggleBundle" ? "setBundleEnabled" : action === "plugins/toggle" ? "setPluginEnabled" : null;
        if (!method || typeof args.enabled !== "boolean" || message !== `pluginManager/${method}: timed out waiting for the Host`) {
          showNotice(action, message, "error");
          return false;
        }
        // The Host can commit before reload finishes. Never replay the write or wait another Host timeout.
        const discover = engineReady();
        const token = seq.plugins = (seq.plugins ?? 0) + 1;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const snapshot = await Promise.race([readPlugins().catch(() => null),
            new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 2000); })]);
          if (!live()) return false;
          if (snapshot && seq.plugins === token) {
            publishPlugins(snapshot, discover);
            errors.update(old => ({ ...old, plugins: "" }));
            const target = action === "plugins/toggleBundle" ? snapshot.rows.find(b => b.name === args.name && !b.error && b.availability !== "missing")
              : snapshot.entries.find(p => p.entryId === args.id);
            if (target && !target.readOnlyReason && target.enabled === args.enabled) return true;
          }
          showNotice(action, t("操作超时，无法确认插件状态，请刷新后检查。", "Request timed out. Refresh to check the plugin state."), "warning");
          return false;
        } finally {
          if (timer !== undefined) clearTimeout(timer);
          if (seq.plugins === token) loading.update(old => ({ ...old, plugins: false }));
        }
      }
      if (!live() || !result) return false;
      const applied = result.application === "applied", failed = result.application === "failed";
      const detail = [result.application, result.restartReason, result.error?.code, result.error?.diagnostic,
        result.pendingBuilds?.length && `pendingBuilds: ${result.pendingBuilds.join(", ")}`, ...result.warnings ?? []].filter(Boolean).join(" · ");
      if (!applied || result.warnings?.length || result.pendingBuilds?.length) showNotice(action, detail, failed ? "error" : "warning");
      await refresh("plugins");
      if (!live()) return false;
      if (action === "plugins/install" || action === "plugins/remove") void refresh("market");
      if (action === "plugins/remove" && applied) await localExtensions.revoke(String(args.name));
      return applied || result.application === "restart-required" || result.application === "overridden";
    });
    return ok ?? false;
  }
  // A newly selected package may have no loader entry until the Host applies
  // its patch. Ask it to republish this package, then use its actual entry ID.
  async function reloadComponent(name: string, rowId: string) {
    const live = pluginGuard();
    if (!(await pluginChange("plugins/toggleBundle", { name, enabled: true })) || !live()) return;
    const bundle = bundles().find((item) => item.name === name);
    const row = bundle?.rows.find((item) => item.rowId === rowId);
    if (!bundle?.enabled || !row?.entryId || errors().plugins) {
      showNotice(
        name,
        errors().plugins ||
          t(
            "组件尚未加载，请重启内核后重试。",
            "Component not loaded. Restart the runtime and retry.",
          ),
        "warning",
      );
      return;
    }
    const entry = plugins().find((item) => item.entryId === row.entryId);
    if (entry && !entry.enabled && !entry.readOnlyReason)
      await pluginChange("plugins/toggle", { id: entry.entryId, enabled: true }, name);
  }
  async function toggleEmbedded(name: string, enabled: boolean): Promise<boolean> {
    const meta = catalog.meta(name);
    const bundle = bundles().find(b => b.name === name);
    const hostId = bundle?.rows.find(row => row.rowId === meta?.hostRowId)?.entryId;
    const entry = plugins().find(row => row.entryId === hostId);
    if (!meta || !entry || entry.readOnlyReason || bundle?.readOnlyReason) return false;
    const setting = meta.enabledSetting;
    if (!entry.enabled || !setting) {
      const live = pluginGuard();
      const changed = await pluginChange("plugins/toggle", { id: entry.entryId, enabled }, name);
      if (!changed || !live() || !setting || !enabled) return changed;
    }
    const live = pluginGuard();
    const ok = await track(name, async () => {
      try {
        const description = await describeSettings();
        if (!live()) return false;
        const view = description.namespaces.find(v => v.ns === setting.ns);
        if (!description.writable || !view || typeof view.value[setting.key] !== "boolean")
          throw new Error(t("无法修改当前设备的插件设置", "Cannot edit plugin settings on this device"));
        if (view.value[setting.key] !== enabled) {
          const result = await requestAsync<typeof view>("dsh/rpc", { method: "settings/mutate", args: {
            ns: setting.ns, expectedRevision: view.revision, ops: [{ op: "set", path: [setting.key], value: enabled }],
          } });
          if (result?.value?.[setting.key] !== enabled) throw new Error(t("设置未保存", "Settings were not saved"));
        }
        return live();
      } catch (error) {
        if (live()) showNotice(name, error instanceof Error ? error.message : String(error), "error");
        return false;
      } finally {
        if (live()) await refresh("plugins");
      }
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
  function installScope() {
    const guard = pluginGuard();
    return () => guard() && (!runtime || !!runtime()?.connected);
  }
  async function registries() {
    const current = installScope();
    const data = await requestAsync<unknown>("plugins/registries");
    return current() ? offeredRegistries(data) : [];
  }
  async function inspectPlugin(spec: string, registry: string, catalog?: { name: string; version: string }) {
    const current = installScope();
    if (!current() || !spec.trim() || (registry && !normalizeRegistry(registry))) return null;
    const data = await requestAsync<unknown>("plugins/inspect", { spec, ...(registry ? { registry } : {}) });
    const review = reviewInstall(spec, data, catalog);
    if (!current()) return null;
    if (data && typeof data === "object" && "status" in data && data.status === "refused" && "problem" in data) {
      const messages: Record<string, string> = {
        "invalid-spec": t("无法识别这个包名或地址", "Unrecognized package name or address"),
        "already-installed": t(
          "该插件已安装，可在插件列表查看兼容更新",
          "Already installed. Check the plugin list for compatible updates.",
        ),
        "not-found": t("未找到相关插件", "Plugin not found"),
        "incompatible-version": t(
          "没有与当前 DSH 兼容的插件版本",
          "No plugin version is compatible with this DSH version.",
        ),
        "unknown-engine": t(
          "无法读取 DSH 版本，请重连设备后重试",
          "Reconnect to check the DSH version.",
        ),
        "not-a-package": t("该路径不存在或不是有效的插件包", "The path does not exist or is not a valid package"),
        "not-a-bundle": t("这个包没有声明组合包，无法作为插件安装", "This package does not declare a plugin bundle"),
        network: t("无法连接插件源，请检查网络后重试", "Cannot reach the plugin registry. Check the network and retry."),
      };
      if (typeof data.problem === "string" && Object.hasOwn(messages, data.problem)) throw new Error(messages[data.problem]);
    }
    if (!review || (review.registry && !normalizeRegistry(review.registry))) return null;
    return { ...review, registry: review.registry ?? (registry || undefined), current };
  }
  async function installPlugin(
    review: InstallReview & { current: () => boolean },
    key: string,
    update?: PluginUpdate,
  ): Promise<boolean> {
    const { spec: clean, registry, current } = review;
    if (!current() || !clean || busy(key) || pendingInstall()?.current()) return false;
    const requestId = crypto.randomUUID();
    let finish!: (ok: boolean) => void;
    const result = new Promise<boolean>(resolve => { finish = resolve; });
    pendingInstall.set({ requestId, current, key, review, result, update });
    mirrorRecovery.set(false);
    let active = true;
    installError.set("");
    installLine.set(clean);
    const timer = setInterval(() => {
      if (!current()) { clearInterval(timer); return; }
      void bridge.requestAsync<{ spec: string; running: boolean; line: string; error?: string | null }>("plugins/installProgress")
        .then(p => {
          if (active && current() && p && p.line && (!p.spec || p.spec === clean)) installLine.set(p.line);
        }, () => {});
    }, 150);
    const ok = await track(key, async () => {
      try {
        let result: InstallResult | null;
        try {
          result = update
            ? await requestAsync<InstallResult>("plugins/update", { ...update, requestId })
            : await requestAsync<InstallResult>("plugins/install", {
                requestId,
                spec: clean,
                ...(registry ? { registry } : {}),
              });
        } catch (error) {
          if (update) throw error;
          if (!current()) return false;
          // Reconcile the original host request; never replay an install after a lost reply.
          result = await requestAsync<InstallResult | null>("plugins/waitForInstall", { requestId });
          if (!result) throw error;
        }
        if (!current()) return false;
        if (!result) {
          installError.set(t("安装失败，请重试。", "Installation failed. Please retry."));
          return false;
        }
        if (result.application === "failed") {
          mirrorRecovery.set(githubRecovery(review, result));
          installError.set(result.error?.diagnostic || result.error?.code || t("安装失败，请重试。", "Installation failed. Please retry."));
          return false;
        }
        installError.set("");
        installLine.set("");
        if (update) updateRequiresRestart.set(result.application === "restart-required");
        void refresh("market");
        await refresh("plugins");
        if (!current()) return false;
        const name = review.identity?.slice(0, review.identity.lastIndexOf("@")) ?? key;
        const installed = bundles().find((b) => b.name === name);
        if (installed?.dshNsh) await localExtensions.install(installed);
        return (
          result.application === "applied" ||
          result.application === "restart-required" ||
          result.application === "overridden"
        );
      } catch (e) {
        if (current()) installError.set(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        if (update && current() && installError()) {
          // The Host may have restored the old version or failed during
          // removal. Refresh even when the reply was lost, without replaying.
          await refresh("plugins");
          if (current()) void refresh("market");
        }
      }
    });
    active = false;
    finish(ok ?? false);
    if (pendingInstall()?.requestId === requestId) pendingInstall.set(null);
    clearInterval(timer);
    return ok ?? false;
  }
  return {
    resetDevice,
    builtins: builtinPolicy((message) => showNotice("DSH NSH", message, "error")),
    localExtensions,
    tasks,
    bundles,
    plugins,
    pluginDiscovery,
    market,
    servers,
    revision,
    status,
    errors,
    loading,
    busy,
    refresh,
    observe,
    watchPlugins,
    pluginChange,
    reloadComponent,
    incompatiblePlugins,
    pluginUpdates,
    checkPluginUpdates,
    pluginRelease,
    updatePlugin,
    updateRequiresRestart,
    installScope,
    registries,
    inspectPlugin,
    installLine,
    installError,
    mirrorRecovery,
    pendingInstall: () => {
      const item = pendingInstall();
      return item?.current() ? item : null;
    },
    cancelInstall: () => {
      const item = pendingInstall();
      if (item?.current()) void callAsync("plugins/cancelInstall", { requestId: item.requestId });
    },
    clearInstallState: () => { installLine.set(""); installError.set(""); mirrorRecovery.set(false); }, installPlugin,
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

import {
  agentMemory,
  meshActive,
  meshScopes,
  type AgentQuota,
  type AgentSection,
} from "../supermesh/memory";
import { cleanup, computed, effect, linkedSignal, signal } from "nsh";
import type { DshStore } from "../../../client/shared/app-store";
import { isAdapterActive } from "../../../client/inject/activation";
import { dsBotMeta } from "../bot/meta";

export type Translate = (zh: string, en: string) => string;
export type Scope = {
  id: string;
  name: string;
  kind: "personal" | "workspace" | "bot" | "room" | "supermesh";
  readOnly?: boolean;
};
export type Policy = {
  capture: boolean;
  recall: boolean;
  review: boolean;
  learning: boolean;
  approval: boolean;
  analysis: { provider: string; model: string } | null;
  embedding: string;
};
export type Options = { policy: Policy; embeddings: { id: string; name: string }[] };
export const categories = ["activity", "context", "identity", "preference", "rule"] as const;
export const statuses = ["active", "paused", "ended", "fragment"] as const;
export type Category = (typeof categories)[number];
export type Status = (typeof statuses)[number];
export type Source = {
  session: string;
  text: string;
  time: number;
  seq?: number;
  turn?: number;
  correction?: boolean;
};
export const identityTypes = ["personal", "professional", "demographic"] as const;
export type Identity = (typeof identityTypes)[number];
export type Version = {
  identityType?: Identity;
  id: string;
  version: number;
  kind: Category;
  title: string;
  text: string;
  tags: string[];
  date: number;
  nextSteps?: string;
  openQuestions?: string;
  status: Status;
  state: "enabled" | "disabled" | "pending";
  origin: "manual" | "ai" | "bot" | "supermesh";
  updated: number;
};
export type Memory = Version & {
  section?: AgentSection;
  sources: Source[];
  uses: Source[];
  revisions: Version[];
  remote?: { source?: string; by?: string; expired?: boolean };
};
export type Job = {
  requestId: string;
  session: string;
  scope: string;
  from: number;
  to: number;
  saved: number;
  skipped: number;
  reason?: string;
  state: "running" | "failed" | "done" | "cancelled";
  done: number;
  total: number;
};
type Result = {
  rows: Memory[];
  revision: number;
  share: boolean;
  quota?: AgentQuota;
  job: Job | null;
};
export function identityLabels(t: Translate) {
  return {
    personal: t("角色", "Role"),
    professional: t("职业", "Profession"),
    demographic: t("属性", "Attribute"),
  };
}
export function labels(t: Translate) {
  return {
    overview: t("概览", "Overview"),
    activity: t("活动", "Activities"),
    context: t("情境", "Contexts"),
    identity: t("身份", "Identities"),
    preference: t("偏好", "Preferences"),
    rule: t("自进化", "Self-evolution"),
    active: t("进行中", "In progress"),
    paused: t("搁置", "On hold"),
    ended: t("已结束", "Ended"),
    fragment: t("零散进展", "Fragments"),
    supermesh: t("超级代理", "Supermesh"),
    facts: t("业务事实", "Business facts"),
    people: t("人物与偏好", "People and preferences"),
    groups: t("群聊约定", "Group agreements"),
    decisions: t("近期决策", "Recent decisions"),
    personal: t("全局记忆", "Global memory"),
    workspace: t("工作区", "Workspace"),
    bot: t("机器人", "Bot"),
    room: t("群聊", "Group"),
  };
}
export function scopeName(scope: Scope, t: Translate) {
  return scope.kind === "workspace" && scope.name === "default-workspace"
    ? t("默认工作区", "Default workspace")
    : scope.name;
}
export function scopeLabel(scope: Scope, t: Translate) {
  return [labels(t)[scope.kind], scopeName(scope, t)].filter(Boolean).join(" · ");
}
export function memoryApi(store: DshStore) {
  const device = store.deviceScope();
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const current = () => !disposed && store.deviceScope() === device;
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  async function request<T>(body: object) {
    if (!current()) throw Error("disposed");
    const response = await store.requestAsync<{ ok: boolean; error?: string; value: T }>(
      "dsh/http",
      {
        path: "/api/nsh-memory",
        method: "POST",
        body,
      },
    );
    if (!current()) throw Error("disposed");
    if (!response?.ok) {
      const messages: Record<string, string> = {
        busy: t("已有分析任务正在运行", "An analysis is already running"),
        readonly: t("此范围只读", "This scope is read-only"),
        conflict: t("记忆已更改，请刷新后重试", "Memory changed. Refresh and try again."),
        duplicate: t("已存在相同记忆", "This memory already exists"),
        length: t("机器人记忆限单行 300 字", "Bot memories allow one line of up to 300 characters"),
        unavailable: t("此范围不可用", "Scope unavailable"),
        bot: t("机器人记忆暂不可用", "Bot memory unavailable"),
      };
      throw Error(
        messages[response?.error ?? ""] || t("记忆服务暂不可用", "Memory service unavailable"),
      );
    }
    return response.value;
  }
  return { current, request, t };
}

export function memoryController(store: DshStore, initial = "", includeAgents = true) {
  const { request, current, t } = memoryApi(store);
  const scopes = signal<Scope[]>([]);
  const scope = signal(initial || "personal");
  const selected = computed(() => scopes().find((item) => item.id === scope()));
  const data = signal<Result | undefined>(undefined);
  const rows = computed(() => data()?.rows ?? []);
  const job = computed(() => data()?.job ?? null);
  const mesh = () => selected()?.kind === "supermesh";
  const agentsEnabled = computed(() => includeAgents && meshActive(store));
  const botsEnabled = computed(() => isAdapterActive(store, dsBotMeta));
  const available = (item: Scope) => {
    if (item.kind === "supermesh") return agentsEnabled();
    if (item.kind === "bot" || item.kind === "room") return botsEnabled();
    return true;
  };
  const error = signal("");
  const scopeError = signal("");
  const pickingScope = signal(false);
  const busy = signal(false);
  const query = signal("");
  const matches = linkedSignal<string[] | undefined>(() => {
    query();
    scope();
    data();
    return undefined;
  });
  const results = computed(() => {
    const ids = matches();
    const text = query().trim().toLowerCase();
    if (!text) return rows();
    if (ids)
      return rows()
        .filter((row) => ids.includes(row.id))
        .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    return rows().filter((row) =>
      [row.text, row.title, row.nextSteps, row.openQuestions, ...row.tags]
        .join(" ")
        .toLowerCase()
        .includes(text),
    );
  });
  let revision = 0;
  async function run(action: string, params: object = {}) {
    const ticket = ++revision;
    const active = () => current() && ticket === revision;
    busy.set(true);
    error.set("");
    try {
      if (action === "scopes") {
        scopeError.set("");
        const list = (await request<Scope[]>({ action })).filter(available);
        if (!active()) return false;
        if (agentsEnabled()) {
          const agents = await meshScopes(store).catch(() => {
            if (active()) scopeError.set(t("无法加载超级代理", "Could not load Supermesh agents"));
            return scopes().filter((item) => item.kind === "supermesh");
          });
          if (!active()) return false;
          list.push(...agents);
        }
        scopes.set(list);
        if (!list.some((item) => item.id === scope())) {
          data.set(undefined);
          query.set("");
          scope.set("personal");
        }
        action = "list";
      }
      if (mesh()) {
        const result = await agentMemory(store, scope(), action, params, active);
        if (!active()) return false;
        const rows = result.entries.map((entry): Memory => {
          const date =
            Date.parse(entry.updatedAt + "T00:00:00") || Date.parse(entry.updatedAt) || 0;
          return {
            id: entry.id,
            kind:
              entry.section === "decisions"
                ? "activity"
                : entry.section === "people"
                  ? "identity"
                  : "context",
            section: entry.section,
            state: "enabled",
            origin: "supermesh",
            status: "active",
            version: 1,
            title: "",
            text: entry.content,
            tags: [],
            date,
            updated: date,
            sources: [],
            uses: [],
            revisions: [],
          };
        });
        data.set({ rows, quota: result.quota, share: false, revision: 0, job: null });
      } else {
        const next = await request<Result>({ ...params, action, scope: scope() });
        if (!active()) return false;
        data.set(next);
      }
      return active();
    } catch (e) {
      if (active()) {
        const message = e instanceof Error ? e.message : String(e);
        if (action === "scopes") scopeError.set(message);
        else if (!mesh()) error.set(message);
        else if (message === "conflict")
          error.set(t("记忆已更改，请刷新后重试", "Memory changed. Refresh and retry."));
        else if (/quota|limit_exceeded|chars_exceeded|too_long/.test(message))
          error.set(t("已达到主代理记忆配额", "Agent memory quota reached"));
        else error.set(t("无法访问主代理记忆，请重试", "Cannot access agent memories. Retry."));
      }
      return false;
    } finally {
      if (active()) busy.set(false);
    }
  }
  function select(id: string) {
    query.set("");
    scope.set(id);
    data.set(undefined);
    void run("list");
  }
  effect(() => {
    const text = query().trim();
    const id = scope();
    const loaded = data();
    if (!text || !loaded || mesh()) return;
    let live = true;
    const timer = setTimeout(() => {
      void request<string[]>({ action: "search", scope: id, query: text })
        .then((ids) => {
          if (live) matches.set(ids);
        })
        .catch(() => {});
    }, 260);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  });
  let hadAgents = agentsEnabled();
  let hadBots = botsEnabled();
  effect(() => {
    const agents = agentsEnabled(),
      bots = botsEnabled();
    if (agents === hadAgents && bots === hadBots) return;
    hadAgents = agents;
    hadBots = bots;
    const previous = selected();
    scopes.set(scopes().filter(available));
    if (previous && !available(previous)) {
      data.set(undefined);
      scope.set("personal");
      query.set("");
    }
    void run("scopes");
  });
  async function analyze(from: number, to: number) {
    if (busy() || mesh()) return;
    const ticket = ++revision;
    busy.set(true);
    error.set("");
    try {
      const result = await request<Job>({
        action: "analyze",
        scope: scope(),
        from,
        to,
        language: t("zh", "en"),
      });
      if (!current() || ticket !== revision) return;
      if (!result?.session)
        throw Error(
          t(
            "请重启设备上的 DSH 以启用分析会话",
            "Restart DSH on this device to enable analysis chats",
          ),
        );
      store.reloadSessions();
      return result.session;
    } catch (e) {
      if (current() && ticket === revision) error.set(e instanceof Error ? e.message : String(e));
    } finally {
      if (current() && ticket === revision) busy.set(false);
    }
  }
  void run("scopes");
  return {
    store,
    t,
    scopes,
    scope,
    selected,
    data,
    rows,
    results,
    query,
    job,
    error,
    scopeError,
    pickingScope,
    busy,
    run,
    select,
    analyze,
    mesh,
  };
}
export type Controller = ReturnType<typeof memoryController>;

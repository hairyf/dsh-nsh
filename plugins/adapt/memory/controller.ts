import { cleanup, computed, effect, linkedSignal, signal } from "nsh";
import type { DshStore } from "../../../client/shared/app-store";

export type Translate = (zh: string, en: string) => string;
export type Scope = {
  id: string;
  name: string;
  kind: "personal" | "workspace" | "bot" | "room";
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
export type Version = {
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
  origin: "manual" | "ai" | "bot";
  updated: number;
};
export type Memory = Version & {
  sources: Source[];
  uses: Source[];
  revisions: Version[];
  remote?: { source?: string; by?: string; expired?: boolean };
};
export type Job = {
  state: "running" | "failed" | "done" | "cancelled";
  done: number;
  total: number;
};
type Result = { rows: Memory[]; revision: number; share: boolean; job: Job | null };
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
    personal: t("个人记忆", "Personal memory"),
    workspace: t("工作区", "Workspace"),
    bot: t("机器人", "Bot"),
    room: t("群聊", "Group"),
  };
}
export function scopeLabel(scope: Scope, t: Translate) {
  return [labels(t)[scope.kind], scope.name].filter(Boolean).join(" · ");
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

export function memoryController(store: DshStore, initial = "") {
  const { request, current, t } = memoryApi(store);
  const scopes = signal<Scope[]>([]);
  const scope = signal(initial || "personal");
  const selected = computed(() => scopes().find((item) => item.id === scope()));
  const data = signal<Result | undefined>(undefined);
  const rows = computed(() => data()?.rows ?? []);
  const job = signal<Job | null>(null);
  const error = signal("");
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
        const list = await request<Scope[]>({ action });
        if (!active()) return false;
        scopes.set(list);
        if (!list.some((item) => item.id === scope())) {
          data.set(undefined);
          job.set(null);
          query.set("");
          scope.set("personal");
        }
        action = "list";
      }
      const body = { ...params, action, scope: scope() };
      if (action === "analyze" || action === "cancel") {
        const next = await request<Job>(body);
        if (active()) job.set(next);
      } else {
        const next = await request<Result>(body);
        if (!active()) return false;
        data.set(next);
        job.set(next.job);
      }
      return active();
    } catch (e) {
      if (active()) error.set(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      if (active()) busy.set(false);
    }
  }
  function select(id: string) {
    query.set("");
    scope.set(id);
    data.set(undefined);
    job.set(null);
    void run("list");
  }
  effect(() => {
    const text = query().trim();
    const id = scope();
    const loaded = data();
    if (!text || !loaded) return;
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
  effect(() => {
    const id = scope();
    if (job()?.state !== "running" || busy()) return;
    let live = true;
    const timer = setTimeout(() => {
      void request<Job | null>({ action: "progress", scope: id })
        .then((next) => {
          if (!live) return;
          job.set(next);
          if (next?.state !== "running") void run("list");
        })
        .catch(() => {
          if (!live) return;
          job.set(null);
          error.set(t("无法获取进度", "Could not load progress"));
        });
    }, 800);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  });
  void run("scopes");
  return { t, scopes, scope, selected, data, rows, results, query, job, error, busy, run, select };
}
export type Controller = ReturnType<typeof memoryController>;

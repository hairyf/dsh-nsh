import type { DshStore } from "../../shared/app-store";
import type { BackgroundJob, ContextBreakdown, StatusBarConfig } from "../../shared/contracts/models";
import { localized } from "../utils/locale.ts";
import {
  USED_SEGMENTS, attributeBarTokens, cacheField, formatContextUsage, inlineTokens, lastUsage, tpsField,
} from "./status-metrics.ts";

// As in StatusLine's MINIMAL_UI_STATUS_BAR, ignore saved decoration switches
// but keep the reference's default metrics, not the user's expanded set.
export const MINIMAL_UI_STATUS_BAR: StatusBarConfig = {
  compact: true, model: true, thinking: true, cwd: true, contextUsage: true,
  cache: true, cacheScope: "both", cost: true, goal: true, jobs: true,
  tokens: false, tps: false, gitBranch: false, sessionTitle: false, sessionId: false,
  mode: false, contextBar: false, activity: false, trajectory: false, shortcutHint: false,
};

type FieldKey = "starting" | "model" | "tps" | "jobs" | "effort" | "mode" | "cache" | "tokens"
  | "cost" | "goal" | "git" | "cwd" | "title" | "sessionId" | "ctx";

export interface Field {
  key: FieldKey;
  text: string;
  detail: string;
}

function jobDuration(job: BackgroundJob) {
  const seconds = Math.max(0, Math.floor((job.startedAt ? Date.now() - job.startedAt : job.durationMs) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`;
}

function contextDetail(ctx: ContextBreakdown, usedLabel: string) {
  const sizes = attributeBarTokens(ctx);
  const segments = sizes.some((n) => n > 0)
    ? USED_SEGMENTS.map(({ short }, i) => `${short} ${inlineTokens(sizes[i])}`).join(" · ")
    : `${usedLabel} ${inlineTokens(ctx.totalTokens)}`;
  const pct = (ctx.totalTokens / ctx.maxTokens * 100).toFixed(1);
  const counts = `${inlineTokens(ctx.totalTokens)}/${inlineTokens(ctx.maxTokens)}`;
  return `${pct}% · ${counts} · free ${inlineTokens(ctx.maxTokens - ctx.totalTokens)} · ${segments}`;
}

export function statusFields(store: DshStore, bar: StatusBarConfig, columns: number) {
  const session = store.transcript();
  const { metrics, context, goal } = session;
  const settings = store.settings();
  const lang = settings.lang;
  // A draft's local blank transcript predates the host catalog and any
  // /model or /effort choice. Once bound, the session's next route wins.
  const bound = !!store.activeSessionId();
  const modelId = bound ? session.model : settings.defaultModel;
  const effort = bound ? session.effort : settings.defaultEffort;
  const cwd = session.cwd ?? (!bound ? store.workspaces()[0]?.path : undefined);
  const left: Field[] = [];
  const right: Field[] = [];
  const model = store.currentModel();
  const rt = store.runtime();
  const phase = rt.phase;
  if (store.starting?.() || phase === "starting" || phase === "detecting" || phase === "downloading") {
    const pct = store.progress?.()?.percent;
    const text = phase === "detecting"
      ? localized(lang, "Locating DSH…", "正在检测 DSH…")
      : phase === "downloading"
        ? localized(lang, `Downloading DSH${pct ? ` ${pct}%` : "…"}`, `正在下载 DSH${pct ? ` ${pct}%` : "…"}`)
        : localized(lang, "Starting DSH…", "正在启动 DSH…");
    left.push({ key: "starting", text, detail: phase });
  } else if (phase === "error") {
    left.push({ key: "starting", text: localized(lang, "⚠ DSH unavailable · retry", "⚠ DSH 未就绪 · 点击重试"), detail: rt.lastError || phase });
  }
  if (bar.model && modelId) {
    const detail = [`model ${modelId}${model?.label && model.label !== modelId ? ` (${model.label})` : ""}`];
    if (model?.provider) detail.push(`provider ${model.provider}`);
    if (model && model.contextWindow > 0) detail.push(`ctx ${inlineTokens(model.contextWindow)}`);
    detail.push(localized(lang, "click or /model to switch the model", "点击或 /model 切换模型"));
    left.push({ key: "model", text: modelId, detail: detail.join(" · ") });
  }
  if (bar.tps) {
    const text = tpsField(metrics, session.running);
    // The service publishes recent samples without timestamps, not avg60.
    const stats = metrics.tpsSamples.length
      ? ` · mean ${metrics.tpsAvg.toFixed(1)} · p95 ${metrics.tpsP95.toFixed(1)}` : "";
    if (text) left.push({ key: "tps", text, detail: `tps ${Math.round(metrics.tpsCurrent)}${stats}` });
  }
  if (bar.jobs) {
    const live = session.jobs.filter(({ status }) => status === "running" || status === "stopping");
    if (live.length) {
      const shown = live
        .slice(0, 3)
        .map((job) => `${job.id} ${job.description ?? job.command} (${jobDuration(job)})`);
      if (live.length > 3) shown.push(`+${live.length - 3}`);
      left.push({ key: "jobs", text: `● ${live.length}`, detail: `jobs ${shown.join(" · ")}` });
    }
  }
  if (bar.thinking && effort) {
    const hint = localized(lang, "click or /effort to adjust reasoning effort", "点击或 /effort 调整推理强度");
    left.push({ key: "effort", text: store.choiceName("effort", effort), detail: `effort ${effort} · ${hint}` });
  }
  const permission = bound ? session.permission : settings.defaultPermission;
  const marked = session.planMode || (permission && permission !== "workspace-write" && permission !== "default");
  if (bar.mode && marked) {
    const text = session.planMode ? localized(lang, "Plan", "计划") : store.choiceName("permission", permission);
    const hint = localized(lang, "click or /permission to switch the permission mode", "点击或 /permission 切换权限模式");
    left.push({ key: "mode", text, detail: `mode ${text} · ${hint}` });
  }
  const input = inlineTokens(metrics.inputTokens);
  const output = inlineTokens(metrics.outputTokens);
  const read = inlineTokens(metrics.cacheReadTokens);
  if (bar.cache) {
    const last = lastUsage(session.items);
    const rates = cacheField(bar.cacheScope, columns, metrics, last);
    if (rates.text) {
      const detail = [`cache ${rates.request}`.trim()];
      if (rates.session) detail.push(`session ${rates.session}`);
      if (last?.cacheReadTokens || metrics.cacheReadTokens) {
        const requestRead = last ? `${last.cacheReadTokens ? inlineTokens(last.cacheReadTokens) : "–"}/` : "";
        detail.push(`read ${requestRead}${metrics.cacheReadTokens ? read : "–"}`);
      }
      detail.push(`input ${last ? `${inlineTokens(last.inputTokens)}/` : ""}${input}`);
      left.push({ key: "cache", text: localized(lang, "cache ", "缓存 ") + rates.text, detail: detail.join(" · ") });
    }
  }
  if (bar.tokens) {
    const detail = [`in ${input}`, `out ${output}`];
    if (metrics.cacheReadTokens > 0) detail.push(`cache read ${read}`);
    detail.push(`total ${inlineTokens(metrics.inputTokens + metrics.outputTokens)}`);
    if (context.maxTokens > 0) detail.push(`ctx ${inlineTokens(context.maxTokens)}`);
    left.push({ key: "tokens", text: `${input}→${output}`, detail: detail.join(" · ") });
  }
  if (bar.cost && metrics.costCny != null) {
    const total = metrics.costCny + (metrics.subagentCostCny ?? 0);
    if (total > 0) {
      const text = `≈¥${total.toFixed(2)}`;
      const detail = [text, `in ${input}`, `out ${output}`, `cache ${read}`];
      if (metrics.subagentCostCny != null && metrics.subagentCostCny > 0) detail.push(`main ¥${metrics.costCny.toFixed(2)}`, `subagent ¥${metrics.subagentCostCny.toFixed(2)}`);
      left.push({ key: "cost", text, detail: detail.join(" · ") });
    }
  }
  if (bar.goal && (goal.active || goal.paused || goal.objective)) {
    const status = goal.phase || (goal.paused ? "paused" : goal.active ? "active" : "");
    const glyph = status === "active" ? "●" : status === "paused" ? "⏸" : status === "complete" ? "✓" : "!";
    const text = `${store.settings().minimal ? "goal" : glyph} ${status}`;
    right.push({ key: "goal", text, detail: `goal ${status} · ${goal.objective}` });
  }
  if (bar.gitBranch) {
    const git = store.gitStatus();
    if (git.branch) right.push({ key: "git", text: git.branch, detail: `git ${git.branch} · ${git.dirtyCount} dirty` });
  }
  if (bar.cwd && cwd) {
    const parts = cwd.split(/[\\/]/).filter(Boolean);
    const text = bar.compact ? parts[parts.length - 1] || cwd : cwd;
    right.push({ key: "cwd", text, detail: `cwd ${cwd}` });
  }
  if (bar.sessionTitle && session.title) right.push({ key: "title", text: session.title, detail: `title ${session.title}` });
  if (bar.sessionId && session.sessionId) {
    right.push({ key: "sessionId", text: `#${session.sessionId.slice(0, 8)}`, detail: `# ${session.sessionId} · /trace` });
  }
  const usage = bar.contextUsage ? formatContextUsage(context, bar.compact) : "";
  const ctx: Field[] = usage ? [{ key: "ctx", text: `ctx ${usage}`, detail: contextDetail(context, localized(lang, "used", "已用")) }] : [];
  return bar.compact ? { left: [...left, ...right], right: ctx } : { left: [...left, ...ctx], right };
}

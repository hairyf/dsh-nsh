import { drawerCopy } from "./detail-copy";
import type { Translate } from "../contracts";

// ds-bot/src/client/text.js: runStatsOf & usageOf. Session counters come from
// run-stats; the account's rolling day/week/month totals are a separate view.
export type RunStats = {
  sessionStats?: { turns?: number; decodeMs?: number; decodeTokens?: number };
  tokenUsage?: {
    uncachedInputTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    outputTokens?: number;
  };
  contextPressure?: { projectedTokens?: number; pressureTokens?: number; contextWindow?: number };
};
export { currentPart } from "../../shared/api";
const formatTokens = (count: number) =>
  count >= 1e6
    ? `${(count / 1e6).toFixed(1)}M`
    : count >= 1e3
      ? `${(count / 1e3).toFixed(1)}K`
      : String(count);

// Same buckets as the shell's usage pill: every prompt-side billing bucket plus output.
export function usageOf(
  list: { projectionsBySession?: Record<string, { values?: RunStats }> },
  ids: string[],
  t: ReturnType<typeof drawerCopy>,
) {
  let input = 0;
  let cacheRead = 0;
  let output = 0;
  for (const id of ids) {
    const usage = list.projectionsBySession?.[id]?.values?.tokenUsage;
    if (!usage) continue;
    input +=
      (usage.uncachedInputTokens ?? 0) +
      (usage.cacheReadTokens ?? 0) +
      (usage.cacheWriteTokens ?? 0);
    cacheRead += usage.cacheReadTokens ?? 0;
    output += usage.outputTokens ?? 0;
  }
  if (input + output === 0) return "";
  const hit = input > 0 ? Math.round((cacheRead / input) * 100) : 0;
  return t("{tokens} tok · Cache hit {hit}%", { tokens: formatTokens(input + output), hit });
}

// A share that is not whole never reads as 100%: it gets decimals until it does not.
function percentText(part: number, whole: number) {
  if (part >= whole) return "100";
  for (let places = 0; places < 3; places += 1) {
    const text = ((part / whole) * 100).toFixed(places);
    if (Number(text) < 100) return text;
  }
  return "99.99";
}

// One Session's figures from DSH's sessionStats, tokenUsage and contextPressure views, as
// its status bar counts them: turns, output tokens over decode time, cache reads over
// every prompt-side token, and the context in use. Figures with nothing to count yet are left out.
export function runStatsOf(values: RunStats | undefined, t: ReturnType<typeof drawerCopy>) {
  const stats = values?.sessionStats;
  const usage = values?.tokenUsage;
  const pressure = values?.contextPressure;
  const shown = [];
  if (stats?.turns && stats.turns > 0)
    shown.push({
      key: "turns",
      text: stats.turns === 1 ? t("1 turn") : t("{count} turns", { count: stats.turns }),
    });
  if (stats?.decodeMs && stats.decodeMs > 0 && stats.decodeTokens && stats.decodeTokens > 0) {
    const speed = stats.decodeTokens / (stats.decodeMs / 1000);
    shown.push({
      key: "speed",
      text: t("{speed} tok/s", {
        speed: speed >= 10 ? Math.round(speed) : Math.round(speed * 10) / 10,
      }),
    });
  }
  const prompt =
    (usage?.uncachedInputTokens ?? 0) +
    (usage?.cacheReadTokens ?? 0) +
    (usage?.cacheWriteTokens ?? 0);
  if (prompt > 0)
    shown.push({
      key: "cache",
      text: t("Cache hit {hit}%", { hit: percentText(usage?.cacheReadTokens ?? 0, prompt) }),
    });
  const used = pressure?.projectedTokens ?? pressure?.pressureTokens;
  if (
    used !== undefined &&
    Number.isFinite(used) &&
    pressure?.contextWindow &&
    pressure.contextWindow > 0
  ) {
    shown.push({
      key: "context",
      text: t("Context {percent}%", {
        percent: Math.min(100, Math.round((used / pressure.contextWindow) * 100)),
      }),
      title: t("{used} of {total} tokens of context in use", {
        used: formatTokens(used),
        total: formatTokens(pressure.contextWindow),
      }),
    });
  }
  return shown;
}

export type Schedule = {
  id: string;
  sessionId: string;
  botId: string;
  title: string;
  prompt?: string;
  status: string;
  mode?: string;
  scheduledAt: string;
  state?: string;
  kind: string;
  everySeconds: number;
  time?: string;
  timeZone?: string;
  weekdays?: number[];
  expression?: string;
  checkCount?: number;
  triggerCount?: number;
  pausedReason?: string;
};
export type ScheduleView = {
  available?: boolean;
  scriptAvailable?: boolean;
  pending?: boolean;
  restartRequired?: boolean;
  canEnable?: boolean;
  reason?: string;
  tasks?: Schedule[];
};
export function scheduleStatus(view: ScheduleView | undefined, t: Translate) {
  if (!view || view.available || view.scriptAvailable || view.tasks?.length) return "";
  if (view.pending) return t("正在启动定时任务…", "Starting scheduled tasks…");
  if (view.restartRequired)
    return t("重启 DS Bot 后定时任务生效。", "Restart DS Bot for scheduled tasks to take effect.");
  if (view.canEnable || view.reason === "disabled")
    return t("定时任务已关闭", "Scheduled tasks are off");
  if (view.reason === "error") return t("定时任务启动失败", "Scheduled tasks failed to start");
  return t(
    "请在设置的插件页开启自动化任务。",
    "Switch on Automation tasks on the Plugins page in Settings.",
  );
}
// Original PencilIcon and GearIcon from ds-bot/src/client/icons.js.
const asset = (ink: string, paths: string) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="${ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${paths}"/></svg>`,
  );
export const pencil = (ink: string) =>
  asset(
    ink,
    "M9 4H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-3 M14.3 3.7a1.6 1.6 0 0 1 2.3 2.3L10.5 12l-3 .8.8-3z",
  );
export const gear = (ink: string) =>
  asset(
    ink,
    "M10 7.4a2.6 2.6 0 1 1 0 5.2 2.6 2.6 0 0 1 0-5.2z M7.85 4.4l.29-1.87a7.7 7.7 0 0 1 3.72 0l.29 1.87a6 6 0 0 1 1.63.94l1.76-.69a7.7 7.7 0 0 1 1.86 3.23l-1.47 1.18a6 6 0 0 1 0 1.88l1.47 1.18a7.7 7.7 0 0 1-1.86 3.23l-1.76-.69a6 6 0 0 1-1.63.94l-.29 1.87a7.7 7.7 0 0 1-3.72 0l-.29-1.87a6 6 0 0 1-1.63-.94l-1.76.69a7.7 7.7 0 0 1-1.86-3.23l1.47-1.18a6 6 0 0 1 0-1.88L2.6 7.88a7.7 7.7 0 0 1 1.86-3.23l1.76.69a6 6 0 0 1 1.63-.94z",
  );

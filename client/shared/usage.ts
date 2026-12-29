import type { DshStore } from "./app-store";
import { readUsage } from "./usage-history";

export type UsageRange = "last24Hours" | "today" | "thisWeek" | "thisMonth" | "lastSixMonths" | "all";

export interface UsageRequest {
  id: string;
  sessionId: string;
  time: number;
  provider: string;
  model: string;
  endpoint: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
  cacheWriteTokens: number | null;
  failed: boolean;
}

export interface UsageData {
  requests: UsageRequest[];
  unreadableSessions: number;
  providerNames: Map<string, string>;
}

export interface UsageTotals {
  requests: number;
  unknownRequests: number;
  failedRequests: number;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  cacheReportedInputTokens: number;
}

export interface UsageEntry {
  key: string;
  name: string;
  modelName?: string;
  providerName: string | null;
  requests: number;
  tokens: number;
  cacheHitRate: number | null;
}

export interface UsageBucket {
  bucket: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface UsageActivityCell {
  key: string;
  monthIndex: number;
  dayOfMonth: number;
  tokens: number;
  level: 0 | 1 | 2 | 3 | 4;
  inRange: boolean;
}

export interface UsageActivityView {
  timeZone: string;
  startDate: string;
  endDate: string;
  weekCount: number;
  days: UsageActivityCell[];
  monthHeaders: { weekIndex: number; monthIndex: number }[];
  totalTokens: number;
  peakTokens: number;
  activeDays: number;
  longestStreak: number;
  currentStreak: number;
}

export interface UsageStatistics {
  totals: UsageTotals;
  models: UsageEntry[];
  providers: UsageEntry[];
  endpoints: UsageEntry[];
  buckets: UsageBucket[];
  granularity: "hour" | "day";
  calendar: UsageActivityView | null;
  requests: UsageRequest[];
  unreadableSessions: number;
}

const hour = 3_600_000;

function startTime(range: UsageRange, now: number) {
  if (range === "all") return 0;
  if (range === "last24Hours") return now - 24 * hour;
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  if (range === "thisWeek") date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  if (range === "thisMonth") date.setDate(1);
  if (range === "lastSixMonths") {
    // The first day follows the clamped same date six calendar months ago.
    const lastDay = new Date(date.getFullYear(), date.getMonth() - 5, 0).getDate();
    date.setMonth(date.getMonth() - 6, Math.min(lastDay, date.getDate()) + 1);
  }
  return date.getTime();
}

export function loadUsage(
  store: DshStore,
  range: UsageRange,
  cancelled: () => boolean = () => false,
  progress?: (completed: number, total: number) => void,
): Promise<UsageData> {
  return readUsage(store, startTime(range, Date.now()), cancelled, progress);
}

export function usageCacheHitRate(totals: UsageTotals) {
  return totals.cacheReportedInputTokens ? totals.cachedTokens / totals.cacheReportedInputTokens : null;
}

function emptyTotals(): UsageTotals {
  return { requests: 0, unknownRequests: 0, failedRequests: 0, tokens: 0, inputTokens: 0,
    outputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, cacheReportedInputTokens: 0 };
}

function add(totals: UsageTotals, request: UsageRequest) {
  totals.requests++;
  if (request.failed) totals.failedRequests++;
  if (request.inputTokens === null || request.outputTokens === null) {
    totals.unknownRequests++;
    return;
  }
  totals.tokens += request.inputTokens + request.outputTokens;
  totals.inputTokens += request.inputTokens;
  totals.outputTokens += request.outputTokens;
  totals.cacheWriteTokens += request.cacheWriteTokens ?? 0;
  if (request.cachedTokens !== null) {
    totals.cachedTokens += request.cachedTokens;
    totals.cacheReportedInputTokens += request.inputTokens;
  }
}

function distribution() {
  const groups = new Map<string, { name: string; providerName: string | null; modelName?: string; totals: UsageTotals }>();
  return {
    count(request: UsageRequest, key: string, name: string, providerName: string | null = null, modelName?: string) {
      let group = groups.get(key);
      if (!group) {
        group = { name, providerName, modelName, totals: emptyTotals() };
        groups.set(key, group);
      }
      add(group.totals, request);
    },
    entries(): UsageEntry[] {
      return Array.from(groups, ([key, { name, providerName, modelName, totals }]) => ({
        key, name, providerName, modelName, requests: totals.requests, tokens: totals.tokens, cacheHitRate: usageCacheHitRate(totals),
      })).sort((left, right) => right.tokens - left.tokens || right.requests - left.requests);
    },
  };
}

function dayKey(date: Date) {
  const pad = (part: number) => String(part).padStart(2, "0");
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
}

function activity(start: number, now: number, trend: Map<number, UsageTotals>): UsageActivityView {
  const date = new Date(start);
  const startDate = dayKey(date);
  const endDate = dayKey(new Date(now));
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  const peakTokens = Math.max(0, ...Array.from(trend.values(), day => day.tokens));
  const days: UsageActivityCell[] = [];
  const headers: UsageActivityView["monthHeaders"] = [];
  let totalTokens = 0, activeDays = 0, run = 0, longestStreak = 0;
  while (date.getTime() <= now || days.length % 7 !== 0) {
    const key = dayKey(date);
    const monthIndex = date.getMonth();
    const dayOfMonth = date.getDate();
    const inRange = date.getTime() >= start && date.getTime() <= now;
    const tokens = trend.get(date.getTime())?.tokens ?? 0;
    const level = peakTokens ? Math.ceil(4 * tokens / peakTokens) : 0;
    if (inRange && (dayOfMonth === 1 || (key === startDate && dayOfMonth <= 14))) {
      headers.push({ weekIndex: Math.floor(days.length / 7), monthIndex });
    }
    days.push({ key, monthIndex, dayOfMonth, inRange, tokens, level: level as UsageActivityCell["level"] });
    if (tokens) {
      totalTokens += tokens;
      activeDays++;
      longestStreak = Math.max(longestStreak, ++run);
    } else if (key < endDate) run = 0;
    date.setDate(dayOfMonth + 1);
  }
  const weekCount = days.length / 7;
  let timeZone = "";
  try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* Native Date still uses local time. */ }
  return { timeZone, startDate, endDate, weekCount, days, totalTokens, peakTokens, activeDays,
    longestStreak, currentStreak: run, monthHeaders: headers.filter(item => item.weekIndex + 3 <= weekCount) };
}

export function usageStatistics(data: UsageData, range: UsageRange, now = Date.now()): UsageStatistics {
  const start = startTime(range, now);
  const hourly = range === "today" || range === "last24Hours";
  const requests = data.requests.filter(request => request.time >= start && request.time <= now)
    .sort((a, b) => b.time - a.time || a.id.localeCompare(b.id));
  const totals = emptyTotals();
  const models = distribution(), providers = distribution(), endpoints = distribution();
  const trend = new Map<number, UsageTotals>();
  for (const request of requests) {
    add(totals, request);
    const { provider, model, endpoint } = request;
    const name = data.providerNames.get(provider) ?? provider;
    const modelKey = JSON.stringify([provider, model]);
    models.count(request, modelKey, model, name);
    providers.count(request, provider, name);
    if (endpoint) endpoints.count(request, endpoint, endpoint);
    else endpoints.count(request, modelKey, "", name, model);
    if (request.inputTokens === null || request.outputTokens === null) continue;
    const date = new Date(request.time);
    const time = hourly ? request.time - date.getMinutes() * 60_000 - date.getSeconds() * 1000 - date.getMilliseconds()
      : date.setHours(0, 0, 0, 0);
    const bucket = trend.get(time) ?? emptyTotals();
    add(bucket, request);
    trend.set(time, bucket);
  }
  const buckets: UsageBucket[] = [];
  const times = Array.from(trend.keys()); // Newest to oldest, as in requests.
  const cursor = new Date(times[0]);
  // Mirror the upstream 800-point trend cap while retaining every request in totals.
  while (cursor.getTime() >= times[times.length - 1] && buckets.length < 800) {
    const { inputTokens, outputTokens, cachedTokens } = trend.get(cursor.getTime()) ?? emptyTotals();
    buckets.push({ bucket: cursor.toISOString(), inputTokens, outputTokens, cachedTokens });
    if (hourly) cursor.setTime(cursor.getTime() - hour);
    else cursor.setDate(cursor.getDate() - 1);
  }
  return { totals, requests, unreadableSessions: data.unreadableSessions,
    models: models.entries(), providers: providers.entries(), endpoints: endpoints.entries(), buckets: buckets.reverse(),
    granularity: hourly ? "hour" : "day", calendar: range === "lastSixMonths" ? activity(start, now, trend) : null };
}

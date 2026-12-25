import type { ContextBreakdown, SessionMetrics, TranscriptItem } from "../../../shared/contracts/models";
import { cellWidth } from "../utils/cells.ts";

// StatusMetrics.ts: densities replace the five colours. The legend and the
// bar must always use the same order and swatches.
export const USED_SEGMENTS = [
  { key: "systemTokens", label: "system", short: "sys", fill: "█" },
  { key: "promptTokens", label: "prompt", short: "pr", fill: "▓" },
  { key: "assistantTokens", label: "assistant", short: "ast", fill: "▒" },
  { key: "thinkingTokens", label: "thinking", short: "th", fill: "░" },
  { key: "toolTokens", label: "tools", short: "tl", fill: "▌" },
] as const;

export function formatTokens(count: number): string {
  const value = Math.max(0, Math.round(count));
  if (value < 1000) return String(value);
  if (value < 10000) return `${(value / 1000).toFixed(1)}k`;
  if (value < 1000000) return `${Math.round(value / 1000)}k`;
  if (value < 10000000) return `${(value / 1000000).toFixed(1)}M`;
  return `${Math.round(value / 1000000)}M`;
}

// The inline fields use terminal-utils/format's compact notation, not the
// context bar's fixed precision. Do not depend on Intl in the NSH VM.
export function inlineTokens(count: number): string {
  const suffix = ["", "k", "m", "b", "t"];
  let value = Math.max(0, count);
  let unit = 0;
  while (Math.round(value * 10) >= 10000 && unit < suffix.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${Math.round(value * 10) / 10}${suffix[unit]}`;
}

function allocateProportionally(weights: readonly number[], budget: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0 || budget <= 0) return weights.map(() => 0);
  const raw = weights.map((weight) => weight / sum * budget);
  const result = raw.map(Math.floor);
  const remaining = budget - result.reduce((a, b) => a + b, 0);
  const order = raw.map((value, i) => ({ i, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.i - b.i);
  for (const { i } of order.slice(0, remaining)) result[i]++;
  return result;
}

// The wire already supplies five estimates. /compact can change totalTokens
// without changing their sum: never use the sum as the occupancy reading.
function barSegments(ctx: ContextBreakdown): number[] {
  return USED_SEGMENTS.map(({ key }) => Math.max(0, ctx[key]));
}

export function attributeBarTokens(ctx: ContextBreakdown): number[] {
  return allocateProportionally(barSegments(ctx), Math.round(ctx.totalTokens));
}

export function allocateBarColumns(weights: readonly number[], width: number): number[] {
  const count = weights.filter((weight) => weight > 0).length;
  if (!count || count >= width) return allocateProportionally(weights, width);
  const rest = allocateProportionally(weights, width - count);
  return weights.map((weight, i) => weight > 0 ? rest[i] + 1 : 0);
}

export function contextBarColumns(ctx: ContextBreakdown, width: number) {
  const columns = Math.max(0, Math.floor(width));
  const ratio = ctx.maxTokens > 0 ? Math.min(1, Math.max(0, ctx.totalTokens / ctx.maxTokens)) : 0;
  const span = Math.round(ratio * columns);
  const used = allocateBarColumns(barSegments(ctx), span);
  return { used, unclassified: span - used.reduce((a, b) => a + b, 0), free: columns - span };
}

export function contextPressureStep(pct: number) {
  return pct >= 95 ? "error" : pct >= 80 ? "warning" : undefined;
}

export function contextBarReadout(ctx: ContextBreakdown, free: number): string {
  if (ctx.maxTokens <= 0) return "";
  const percent = `${(ctx.totalTokens / ctx.maxTokens * 100).toFixed(1)}%`;
  const full = `${formatTokens(ctx.totalTokens)}/${formatTokens(ctx.maxTokens)} ${percent}`;
  return [full, percent].find((text) => cellWidth(text) <= free) ?? "";
}

export function contextBarBreakdown(ctx: ContextBreakdown, columns: number, usedLabel: string): string {
  if (ctx.maxTokens <= 0) return "";
  const amounts = attributeBarTokens(ctx);
  const raw: { fill: string; label: string; short: string; tokens: number }[] = [];
  USED_SEGMENTS.forEach((segment, i) => {
    if (amounts[i] > 0) raw.push({ ...segment, tokens: amounts[i] });
  });
  if (raw.length === 0 && ctx.totalTokens > 0) {
    raw.push({ fill: "█", label: usedLabel, short: usedLabel, tokens: ctx.totalTokens });
  }
  const free = ctx.maxTokens - ctx.totalTokens;
  if (free > 0) raw.push({ fill: "□", label: "free", short: "free", tokens: free });
  const render = (name: "label" | "short", separator: string) =>
    raw.map((entry) => `${entry.fill}${entry[name]} ${formatTokens(entry.tokens)}`).join(separator);
  for (const separator of [" · ", " "]) {
    const value = render("label", separator);
    if (cellWidth(value) <= columns - 6) return value;
  }
  return render("short", " ");
}

function gauge(fraction: number, width: number): string {
  if (width <= 0) return "";
  const eighths = Math.round(Math.min(1, Math.max(0, fraction)) * width * 8);
  const full = Math.floor(eighths / 8);
  const partial = eighths % 8;
  const fill = "█".repeat(full) + (partial ? " ▏▎▍▌▋▊▉"[partial] : "");
  return `▕${fill}${"·".repeat(width - full - (partial ? 1 : 0))}▏`;
}

// Before the first occupancy sample a session may already know the model's
// window size. A capacity alone is not a reading for either footer surface.
export function hasContextUsage(ctx: ContextBreakdown): boolean {
  return Number.isFinite(ctx.totalTokens) && ctx.totalTokens > 0 && Number.isFinite(ctx.maxTokens) && ctx.maxTokens > 0;
}

export function formatContextUsage(ctx: ContextBreakdown, compact: boolean, hovered = false): string {
  if (!hasContextUsage(ctx)) return "";
  const used = Math.max(0, ctx.totalTokens);
  const percent = Math.min(999, used / ctx.maxTokens * 100);
  const pct = `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
  const counts = `${formatTokens(used)}/${formatTokens(ctx.maxTokens)}`.toLowerCase();
  if (hovered) return `${gauge(used / ctx.maxTokens, cellWidth(counts))} ${pct}`;
  return compact ? `${pct} (${counts})` : `${counts} (${pct})`;
}

export function renderTpsGauge(tps: number, peak: number): string {
  return gauge(tps / Math.max(40, peak), 11);
}

export function renderTpsSparkline(samples: readonly number[]): string {
  const values = samples.slice(-12);
  if (!values.length) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min;
  return values.map((value) => {
    const level = range < 1e-6 ? (max > 0 ? 4 : 0) : Math.round((value - min) / range * 7);
    return "▁▂▃▄▅▆▇█"[level];
  }).join("");
}

export function tpsField(metrics: Pick<SessionMetrics, "tpsCurrent" | "tpsSamples">, running: boolean): string {
  const { tpsCurrent: current, tpsSamples: samples } = metrics;
  if (!samples.length && current <= 0) return "";
  const graph = running ? renderTpsGauge(current, Math.max(current, ...samples)) : renderTpsSparkline(samples);
  return graph ? `${graph} ${Math.round(current)} tps` : `${Math.round(current)} t/s`;
}

export function lastUsage(items: readonly TranscriptItem[]) {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.role === "assistant" && item.inputTokens > 0) return item;
  }
  return undefined;
}

// Unlike the reference port's uncached `input`, the NSH reducer's inputTokens
// includes both cacheReadTokens and cacheWriteTokens.
export function cacheField(
  scope: string, columns: number, metrics: Pick<SessionMetrics, "inputTokens" | "cacheHitRate">,
  usage?: Pick<TranscriptItem, "inputTokens" | "cacheReadTokens">,
) {
  const request = usage && usage.inputTokens > 0
    ? `${(usage.cacheReadTokens / usage.inputTokens * 100).toFixed(1)}%` : "";
  const session = metrics.inputTokens > 0 ? `${metrics.cacheHitRate.toFixed(1)}%` : "";
  const text = scope === "request" ? request : scope === "session" || columns < 80 ? session
    : request && session ? `${request}/${session}` : "";
  return { request, session, text };
}

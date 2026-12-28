import type { SubagentNode, ToolCallView, TrajectoryStep, TranscriptState } from "../../shared/contracts/models";
import { failed } from "../pages/trajectory-model.ts";
import { sanitizeEditableText } from "../prompt/editor.ts";
import { formatTokens } from "../status/status-metrics.ts";
import { cellWidth, truncateCells } from "../utils/cells.ts";

export function duration(ms: number) {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return minutes < 60 ? `${minutes}m${pad(seconds % 60)}s` : `${Math.floor(minutes / 60)}h${pad(minutes % 60)}m`;
}

export function columns(label: string, right: string, width: number, fill = " ") {
  const suffix = truncateCells(right, width);
  const room = width - cellWidth(suffix);
  const left = truncateCells(label.replace(/\s+/g, " "), room - 1);
  return left + fill.repeat(Math.max(0, room - cellWidth(left))) + suffix;
}

export function metricRow(selected: boolean, label: string, value: number, peak: number, right: string, width: number) {
  const meterColumns = Math.min(width, 14, Math.max(1, Math.floor((width - 19) / 3)));
  const detail = truncateCells(` ${right.padStart(6)}`, width - meterColumns);
  const room = width - meterColumns - cellWidth(detail);
  return {
    label: columns(`${selected ? "▸" : " "}${label}`, "", room),
    meterColumns,
    // Retain a visible cell for a nonzero measurement even on short bars.
    percent:
      value > 0 && meterColumns
        ? Math.max(100 / meterColumns, (100 * value) / Math.max(peak, value))
        : 0,
    detail,
  };
}

export function indexTrace(state: TranscriptState) {
  const turns = new Map(state.turns.map(turn => [turn.turn, turn]));
  const tools = new Map<string, ToolCallView>();
  const answers = new Map<string, string>();
  for (const item of state.items) {
    for (const tool of item.tools) tools.set(`tool-${tool.callSeq}-${tool.callId}`, tool);
    if (item.role === "assistant" && item.text) answers.set(`step-${item.seq}`, item.text);
  }
  return { turns, tools, answers };
}

// Header lines occupy space in the ledger, but are not selectable steps.
export function ledgerRows(steps: TrajectoryStep[]) {
  const lines: { index: number; header: boolean }[] = [];
  const offsets: number[] = [];
  let ms = 0, tokens = 0, errors = 0, first = Infinity, last = 0;
  steps.forEach((step, index) => {
    if (step.turn !== steps[index - 1]?.turn) lines.push({ index, header: true });
    offsets.push(lines.length);
    lines.push({ index, header: false });
    ms = Math.max(ms, step.durationMs);
    tokens = Math.max(tokens, step.tokens);
    if (failed(step)) errors++;
    if (step.startedAt > 0) {
      first = Math.min(first, step.startedAt);
      last = Math.max(last, step.startedAt + step.durationMs);
    }
  });
  return { lines, offsets, ms, tokens, errors, span: last > first ? last - first : undefined, turns: lines.length - offsets.length };
}

export function stepLabel(step: TrajectoryStep) {
  const mark = failed(step) ? "!" : step.status === "running" ? "◌" : step.status === "interrupted" ? "×"
    : step.tool ? "⏺" : step.kind === "assistant" ? "✦" : "·";
  return `${mark} ${step.label || step.tool || step.kind}`;
}

// Wrap only the selected preview. Take at most a few rows at a time so an
// unbroken tool result never needs a full scan for every successive line.
export function preview(step: TrajectoryStep, trace: ReturnType<typeof indexTrace>, width: number, full = false) {
  const tool = trace.tools.get(step.id);
  const body = [step.error, tool?.failureReason, tool?.summary, tool?.argsPreview, tool?.outputPreview, trace.answers.get(step.id)]
    .filter((value): value is string => !!value && value !== step.label);
  const heading = `${step.status} · ${step.status === "running" ? "…" : duration(step.durationMs)} · ${formatTokens(step.tokens)} tok`;
  if (full) body.push(`${step.kind} · ${step.id}`);
  return wrapPreview(heading, body, width);
}

export function agentPreview(agent: SubagentNode, width: number) {
  const heading = [agent.status, agent.elapsedMs == null ? "" : duration(agent.elapsedMs), `${formatTokens(agent.tokens)} tok`, agent.model].filter(Boolean).join(" · ");
  return wrapPreview(heading, [agent.role, agent.summary, agent.id, agent.parentId ? `↑ ${agent.parentId}` : ""].filter(Boolean), width);
}

function wrapPreview(heading: string, body: string[], width: number) {
  const result = [heading];
  for (const value of new Set(body)) {
    for (let line of sanitizeEditableText(value).replace(/[\x80-\x9f]/g, "").split("\n")) {
      while (line) {
        const part = line.slice(0, width * 4 + 4);
        // Force an ellipsis when wrapping, then remove just that marker.
        const chunk = cellWidth(part) <= width ? part : truncateCells(part + "  ", width + 1).slice(0, -1);
        if (!chunk) break;
        result.push(chunk);
        line = line.slice(chunk.length);
      }
    }
  }
  return result;
}

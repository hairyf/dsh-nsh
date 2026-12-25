import type { TranscriptState } from "../../../shared/domain-types";
import { formatDuration, thoughtText } from "../messages/transcript-model.ts";
import { truncateCells } from "../utils/cells.ts";
import { localized } from "../utils/locale.ts";
import { formatTokens } from "./status-metrics.ts";

const phases = {
  syncing: ["Syncing session", "同步会话"], sending: ["Sending", "发送中"],
  requesting: ["Waiting for response", "等待响应"], thinking: ["Thinking", "思考中"],
  responding: ["Responding", "回复中"], tool: ["Running", "运行工具"],
  input: ["Preparing tool", "准备工具"],
} as const;
export type Work = { phase: keyof typeof phases; started: number; upload: number; download: number; tool: string };

// Only live host state and unconsumed user requests can keep this row alive.
// A historical user message (including an interrupted one) is not evidence.
export function working(state: TranscriptState, sending: boolean, syncing: boolean, syncError: string): Work | null {
  if (syncError || state.questions.length || state.approvals.length) return null;
  const request = state.queue.find(row => row.sourceKind === "user" && !row.failed);
  const work: Work = { phase: "requesting", started: 0, upload: 0, download: 0, tool: "" };
  if (!state.running) {
    if (sending) work.phase = syncing ? "syncing" : "sending";
    else if (request) work.started = request.createdAt;
    else return null;
    return work;
  }
  const last = state.turns[state.turns.length - 1];
  const turn = last && last.endSeq == null && !last.endReason ? last : undefined;
  work.started = turn?.start ?? 0;
  let chars = 0;
  for (let i = state.items.length - 1; i >= 0; --i) {
    const item = state.items[i];
    if (turn && item.turn < turn.turn) break;
    if (item.role !== "assistant" || item.interrupted || (turn ? item.turn !== turn.turn : !item.streaming)) continue;
    if (!work.upload && item.inputTokens) work.upload = item.inputTokens;
    chars += item.text.length;
    const tool = item.tools.find(t => t.status === "running" || t.status === "pending");
    if (tool && !work.tool) {
      work.phase = tool.status === "running" ? "tool" : "input";
      work.tool = tool.name;
    } else if (item.streaming && work.phase === "requesting") {
      if (item.text) work.phase = "responding";
      else if ((item.reasoningTokens ?? 0) > 0 || thoughtText(item, false)) work.phase = "thinking";
    }
  }
  if (work.phase === "requesting" && state.workingActivity === "Reasoning") work.phase = "thinking";
  work.download = Math.round(chars / 4);
  return work;
}

const frames = ["·", "•", "●", "•", "•", "●", "•", "·"];
export function workLine(work: Work, lang: string, columns: number, elapsed: number, reduced: boolean) {
  const symbol = reduced ? "●" : frames[Math.floor(elapsed / 140) % frames.length];
  const [en, zh] = phases[work.phase];
  const label = localized(lang, en, zh) + (work.tool ? ` ${work.tool}` : "") + "…";
  const time = localized(lang, "", "总") + formatDuration(elapsed);
  const fields = [`${symbol} ${truncateCells(label, Math.max(8, columns - 32))}`, time];
  if (work.upload > 0) fields.push(`↑ ${formatTokens(work.upload)}`);
  fields.push(`↓ ${formatTokens(work.download)} tokens`);
  return truncateCells(fields.join(" · "), columns);
}

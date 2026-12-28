import type { JsonValue, ToolCallView, TranscriptItem, TranscriptState } from "../../shared/domain-types";
import { localized } from "../utils/locale.ts";

// The list and the rail share the same filtered order, including older prompts
// behind the history divider. Only the List's actual rows are windowed.
export const ROW_CAP = 120;
export const RAIL_COLUMNS = 2;

export function cleanText(text: string): string {
  return (
    text
      // oxlint-disable-next-line no-control-regex -- OSC sequences end in BEL or ST, or a truncated stream.
      .replace(/(?:\x1b\]|\x9d)[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c|$)/g, "")
      // oxlint-disable-next-line no-control-regex -- accept both CSI encodings.
      .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g, "")
      .replace(/\r\n/g, "\n")
      .replace(/(?![\t\n])\p{Cc}/gu, "")
  );
}

export function assistantText(item: TranscriptItem): string {
  const text = cleanText(item.text);
  if (!/^[^\S\n]*⏵/.test(text)) return text;
  const body = text.replace(/^[^\n]*\n*/, "");
  // A lone narration line is still a reply once the model has stopped.
  return !item.streaming && !item.attachments.length && !body.trim() ? text : body;
}

export type ThoughtPhase = "live" | "sealed" | "settled";
type Outcome = "completed" | "interrupted" | "error";
export interface TurnLedger {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  durationMs?: number;
  model?: string;
  outcome: Outcome;
}

// Rust folds a batch of calls and the following assistant message into one
// item. The List, the history cap and the rail need *presentation* indices,
// not item indices. Never mutate shared items, including on a replay.
type ToolRow = { id: string; seq: number; kind: "tool"; turn: number; tool: ToolCallView; startedAt?: number; closed: boolean };
export type FeedRow = { id: string; seq: number } & (
  | { kind: "content"; item: TranscriptItem }
  | { kind: "thought"; item: TranscriptItem; phase: ThoughtPhase }
  | ToolRow
  | { kind: "jobs"; members: ToolRow[]; failed: number; killed: number }
  | { kind: "question"; total: number; lines: string[]; error?: string }
  | { kind: "notice"; reason: string }
  | { kind: "summary"; ledger: TurnLedger }
);

export function thoughtExpanded(phase: ThoughtPhase, fold: boolean, toggled: boolean, verbose: boolean) {
  return verbose || (phase !== "settled" && !fold) !== toggled;
}

export function thoughtText(item: TranscriptItem, translate: boolean) {
  const first = translate ? item.reasoningTranslated : item.reasoning;
  const second = translate ? item.reasoning : item.reasoningTranslated;
  const text = first && cleanText(first);
  if (text?.trim()) return text;
  const fallback = second && cleanText(second);
  return fallback?.trim() ? fallback : "";
}

export function thoughtCountLabel(item: TranscriptItem, live: boolean, lang: string) {
  if (item.reasoningTokens == null || item.reasoningTokens <= 0 || thoughtText(item, false)) return "";
  const label = live ? localized(lang, "Thinking", "思考中") : localized(lang, "Thought", "已思考");
  return `${label} · ~${tokens(item.reasoningTokens)} tokens`;
}

function outcome(reason: string): Outcome {
  if (reason === "completed") return "completed";
  return reason === "aborted" || reason === "interrupted" ? "interrupted" : "error";
}

function object(value: JsonValue | undefined) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}

export function failureText(tool: ToolCallView, lang: string) {
  if (tool.failureCode === "AUTO_REVIEW_DENIED") {
    const identity = localized(lang, "Auto review denied; not executed", "自动授权审查拒绝，未执行");
    const reason = cleanText(tool.failureReason?.trim() ?? "");
    return reason ? `${identity} — ${reason}` : identity;
  }
  const detail = cleanText(tool.outputPreview);
  const code = cleanText(tool.failureCode ?? "");
  const name = cleanText(tool.failureName ?? "");
  const identity = [name, code].filter(Boolean).join(": ");
  if (!identity) return detail;
  return detail && detail !== code && detail !== identity ? `${identity} — ${detail}` : identity;
}

// The request panel owns the live ask; only a paired result belongs in the
// transcript. Never expose raw answer JSON through Ctrl+O or a generic card.
function questionRecord(tool: ToolCallView, lang: string) {
  if (tool.status === "error") return { error: failureText(tool, lang), total: 0, lines: [] };
  const list = object(tool.metadata)?.questions;
  const questions = Array.isArray(list) ? list : [];
  let answers: JsonValue[] = [];
  try {
    const payload = object(JSON.parse(tool.outputPreview))?.answers;
    if (Array.isArray(payload)) answers = payload;
  } catch {
    // Older or incomplete records still establish that the ask settled.
  }
  const lines: string[] = [];
  questions.forEach((entry, i) => {
    const question = object(entry);
    const answer = object(answers[i]);
    if (!question || !answer) return;
    const prompt = typeof question.question === "string" ? question.question : "";
    const selected = Array.isArray(answer.selected) ? answer.selected.filter(label => typeof label === "string").join("、") : "";
    const custom = typeof answer.custom === "string" ? answer.custom : "";
    if (!prompt && !selected && !custom) return;
    const text = question.secret === true ? "••••" : [selected, custom].filter(Boolean).join("：");
    const end = /[\udc00-\udfff]/.test(text[140]) ? 139 : 140;
    lines.push(cleanText(`· ${prompt} → ${text.length <= 140 ? text : `${text.slice(0, end)}…`}`));
  });
  return { total: questions.length, lines };
}

// A successful launch is NOT completion. Only fold when the jobs snapshot
// confirms every member, and never hide a live job in a partially settled run.
function groupJobs(rows: FeedRow[], jobs: TranscriptState["jobs"]) {
  const status = new Map(jobs.map(job => [job.id, job.status]));
  const result: FeedRow[] = [];
  let members: ToolRow[] = [];
  let failed = 0, killed = 0, pending = false;
  function flush() {
    const head = members[0];
    if (!head) return;
    if (members.length >= 3 && !pending) result.push({ kind: "jobs", id: `jobs:${head.id}`, seq: head.seq, members, failed, killed });
    else for (const row of members) result.push(row);
    members = []; failed = killed = 0; pending = false;
  }
  for (const row of rows) {
    if (row.kind !== "tool" || object(row.tool.metadata)?.run_in_background !== true) {
      flush(); result.push(row); continue;
    }
    if (members.length && members[0].turn !== row.turn) flush();
    members.push(row);
    const id = object(row.tool.resultMeta)?.jobId ?? /^started background job (\S+)$/.exec(row.tool.outputPreview.trim())?.[1];
    const phase = typeof id === "string" && row.tool.status === "done" ? status.get(id) : undefined;
    if (phase === "failed") failed++;
    else if (phase === "killed") killed++;
    else if (phase !== "completed") pending = true;
  }
  flush();
  return result;
}

export function projectFeed(state: Pick<TranscriptState, "items" | "turns" | "trajectory" | "running"> & Partial<Pick<TranscriptState, "jobs">>, showUsage: boolean, lang = "en", foldJobs = false) {
  let rows: FeedRow[] = [];
  const traces = new Map(state.turns.map(trace => [trace.turn, trace]));
  const ledgers = new Map<number, TurnLedger>();
  const starts = new Map<string, number>();
  if (state.running) {
    for (const step of state.trajectory.steps) {
      if (step.kind === "tool" && step.status === "running") starts.set(step.id, step.startedAt);
    }
  }
  for (const item of state.items) {
    const { turn, id, seq } = item;
    const trace = traces.get(turn);
    const closed = !!trace?.endReason || item.interrupted || !state.running;
    const live = item.streaming && !closed;
    // Before assistant/message commits its own seq the Rust row can still
    // carry the first tool's seq. Keep new prose after the entire batch,
    // including a question record positioned at its result, not its call.
    let replySeq = seq;
    // callId alone isn't unique, even within one parallel batch. The call
    // event sequence survives the live item's re-key to assistant/message.
    item.tools.forEach((tool, index) => {
      replySeq = Math.max(replySeq, tool.resultSeq ?? tool.callSeq ?? seq);
      const key = tool.callSeq == null ? `legacy:${id}:${index}` : String(tool.callSeq);
      if (tool.name === "ask_user_question") {
        if (tool.status === "done" || tool.status === "error") {
          rows.push({ kind: "question", id: `ask:${key}:${tool.callId}`, seq: tool.resultSeq ?? tool.callSeq ?? seq, ...questionRecord(tool, lang) });
        }
        return;
      }
      rows.push({ kind: "tool", id: `tool:${key}:${tool.callId}`, seq: tool.callSeq ?? seq, turn, tool, closed,
        startedAt: starts.get(`tool-${tool.callSeq}-${tool.callId}`) });
    });
    const thinking = item.role === "assistant" && ((item.reasoningTokens ?? 0) > 0 || !!thoughtText(item, false));
    if (thinking) {
      // A tool-only live item can be re-used by the next model step. An
      // already settled batch must not suppress that step's thinking ticker.
      const active = live && !item.text && !item.tools.some(tool => tool.status === "running");
      rows.push({ kind: "thought", id: `thought:${id}`, seq: replySeq, item,
        phase: active ? "live" : closed ? "settled" : "sealed" });
    }
    if (item.role !== "assistant" || item.text.trim() || (live && !item.tools.length && !thinking) || item.attachments.length ||
        item.dshUiBlocks.length || item.dshAppBlocks.length) {
      rows.push({ kind: "content", id, seq: replySeq, item });
    }
    if (item.role !== "assistant") continue;
    if (item.interrupted && !trace?.endReason) {
      rows.push({ kind: "notice", id: `interrupt:${id}`, seq: replySeq, reason: "interrupted" });
    }
    if (!showUsage) continue;
    let ledger = ledgers.get(turn);
    if (!ledger) {
      ledger = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, durationMs: trace?.durationMs,
        outcome: trace?.endReason ? outcome(trace.endReason) : "completed" };
      ledgers.set(turn, ledger);
    }
    ledger.inputTokens += item.inputTokens;
    ledger.outputTokens += item.outputTokens;
    ledger.cacheReadTokens += item.cacheReadTokens;
    if (item.model) ledger.model = item.model;
  }
  let previousModel: string | undefined;
  state.turns.forEach((trace, index) => {
    if (!trace.endReason) return;
    // An orphaned turn gets closed at the next turn/start, without endSeq.
    const seq = trace.endSeq ?? (state.turns[index + 1]?.startSeq ?? Infinity) - 0.5;
    const key = `${trace.turn}:${trace.startSeq}`;
    if (trace.endReason !== "completed") {
      rows.push({ kind: "notice", id: `notice:${key}`, seq, reason: trace.endReason });
    }
    const ledger = ledgers.get(trace.turn);
    if (!ledger || !(ledger.inputTokens || ledger.outputTokens || ledger.cacheReadTokens)) return;
    if (ledger.model === previousModel) ledger.model = undefined;
    else if (ledger.model) previousModel = ledger.model;
    rows.push({ kind: "summary", id: `usage:${key}`, seq, ledger });
  });
  // Stable ties retain thought → answer and notice → summary. In particular
  // never place a later reply ahead of an intervening user steer.
  rows.sort((a, b) => a.seq - b.seq);
  if (foldJobs && state.jobs?.length) rows = groupJobs(rows, state.jobs);
  const turns: Prompt[] = [];
  let failedCall: string | undefined;
  rows.forEach((row, index) => {
    if (row.kind === "content" && row.item.role === "user") turns.push(prompt(row.item, index));
    if (row.kind === "tool" && row.tool.status === "error") failedCall = row.id;
  });
  return { rows, turns, failedCall };
}

export function promptPreview(text: string): string {
  const head = text.trimStart();
  const end = head.indexOf("\n");
  const line = cleanText(end < 0 ? head : head.slice(0, end)).trim();
  if (line.length <= 120) return line;
  const chars = Array.from(line.slice(0, 242));
  return chars.length > 120 ? `${chars.slice(0, 119).join("")}…` : line;
}

export interface Prompt {
  id: string;
  turn: number;
  index: number;
  preview: string;
}

function prompt(item: TranscriptItem, index: number): Prompt {
  const preview = promptPreview(item.text) || promptPreview(item.attachments.map((attachment) => attachment.name).join(", "));
  return { id: item.id, turn: item.turn, index, preview };
}

export function prompts(items: readonly TranscriptItem[]): Prompt[] {
  const result: Prompt[] = [];
  items.forEach((item, index) => {
    if (item.role !== "user") return;
    result.push(prompt(item, index));
  });
  return result;
}

export interface ReadingPosition {
  // Absolute row index in the unfolded transcript, not in the mounted window.
  index: number;
  offset: number;
  remaining: number;
}

export function timelineTargets(
  turns: readonly Prompt[],
  position: ReadingPosition,
  first: number,
  rowHeight: (index: number) => number,
) {
  let active: Prompt | undefined;
  let up: Prompt | undefined;
  let down: Prompt | undefined;
  for (const turn of turns) {
    if (turn.index < first) {
      up = turn;
      continue;
    }
    if (turn.index < position.index || (turn.index === position.index && position.offset >= 0)) {
      active = turn;
      if (turn.index < position.index || position.offset > 0) up = turn;
      continue;
    }
    // Native List reports its top row and the offset into it. Only the next
    // prompt can be a ↓ target; exclude tail prompts clamped below the top.
    let distance = -position.offset;
    for (let i = position.index; i < turn.index && distance <= position.remaining; i++) {
      distance += rowHeight(i);
    }
    if (distance > 0 && distance <= position.remaining) down = turn;
    break;
  }
  active ??= up ?? turns[0];
  const pinned = active && (active.index < first || active === up) ? active : undefined;
  return { active, pinned, up, down };
}

export function railWindow(count: number, columns: number, rows: number, active: number, bottom: boolean) {
  if (count < 2 || columns < 60 || rows < 3) return null;
  const shown = Math.min(count, rows - 2);
  const anchor = active < 0 ? count - 1 : active;
  const start = Math.min(count - shown, bottom ? anchor : Math.max(0, anchor - Math.floor(shown / 2)));
  return { start, end: start + shown, top: Math.floor((rows - shown - 2) / 2) };
}

export function thoughtPreview(text: string) {
  const lines = text.split("\n");
  const visible = lines.slice(-3);
  if (lines.length > 3) visible[0] = `…${visible[0]}`;
  while (visible.length < 3) visible.push(" ");
  return visible;
}

export function revealEnd(text: string, visible: number) {
  const end = Math.min(text.length, visible + Math.max(3, Math.ceil((text.length - visible) / 8)));
  return end < text.length && /[\udc00-\udfff]/.test(text[end]) ? end + 1 : end;
}

export function foldLines(text: string, marker: (hidden: number) => string, markdown = false) {
  if (text.length <= 1000) return text;
  return text.replace(/[^\n]+/g, line => {
    if (line.length <= 1000) return line;
    // A named URL can cost thousands of source characters but only a few
    // painted cells. Cutting it makes GFM show the (now broken) destination.
    if (markdown) {
      const start = line.lastIndexOf("](", 1000);
      if (start >= 0) {
        const destination = /^\]\(\s*<?https?:\/\/\S+/i.exec(line.slice(start));
        if (destination && start + destination[0].length > 1000) return line;
      }
    }
    const end = /[\udc00-\udfff]/.test(line[1000]) ? 999 : 1000;
    return `${line.slice(0, end)} ${marker(line.length - end)}`;
  });
}

export function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const s = seconds % 60;
  return [h ? `${h}h` : "", m ? `${m}m` : "", s || !seconds ? `${s}s` : ""].filter(Boolean).join(" ");
}

function tokens(n: number) {
  if (n < 1000) return String(n);
  const unit = n >= 999_950 ? 1_000_000 : 1000;
  return `${Math.round(n / unit * 10) / 10}${unit === 1000 ? "k" : "m"}`;
}

export function usage(item: TurnLedger, cacheLabel: string) {
  const parts = [`↑${tokens(item.inputTokens)}`, `↓${tokens(item.outputTokens)}`];
  if (item.cacheReadTokens > 0) parts.push(`${cacheLabel} ${tokens(item.cacheReadTokens)}`);
  if (item.durationMs != null) parts.push(formatDuration(item.durationMs));
  if (item.model) parts.push(item.model);
  return parts.join(" · ");
}

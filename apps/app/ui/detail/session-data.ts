import type { BackgroundJob, ToolCallView, TrajectoryStep, TranscriptItem, TranscriptState, TurnTrace } from "../../../../shared/domain-types";

export type DetailTurn = TurnTrace & {
  prompt?: TranscriptItem;
  steps: TrajectoryStep[];
  input: number;
  output: number;
  cache: number;
};

// A user message's ordinal can refer to the previous turn during replay.
// Match the original durable sequence interval, never a display position.
export function projectTurns(state: TranscriptState) {
  const turns: DetailTurn[] = state.turns.map(trace => ({ ...trace, steps: [], input: 0, output: 0, cache: 0 }));
  const ordinals = new Map(turns.map(t => [t.turn, t]));
  const tools = new Map<string, ToolCallView>();
  let index = 0;
  for (const item of state.items) {
    for (const tool of item.tools) tools.set(`tool-${tool.callSeq}-${tool.callId}`, tool);
    if (item.role === "user") {
      while (index + 1 < turns.length && turns[index + 1].startSeq <= item.seq) index++;
      const trace = turns[index];
      if (trace && item.seq >= trace.startSeq && (trace.endSeq == null || item.seq <= trace.endSeq)) trace.prompt ??= item;
    } else if (item.role === "assistant") {
      const trace = ordinals.get(item.turn);
      if (!trace) continue;
      trace.input += item.inputTokens;
      trace.output += item.outputTokens;
      trace.cache += item.cacheReadTokens;
    }
  }
  for (const step of state.trajectory.steps) ordinals.get(step.turn)?.steps.push(step);
  const dispatches = [...tools.values()].filter(t => t.name === "subagent" || t.name === "subagent_fork");
  return { turns: turns.reverse(), tools, dispatches };
}

export const liveJob = (job: BackgroundJob) => job.status === "running" || job.status === "stopping";
export const elapsed = (turn: DetailTurn, now: number) => turn.durationMs ?? (turn.endReason == null && turn.start > 0 ? Math.max(0, now - turn.start) : null);
export const two = (n: number) => String(n).padStart(2, "0");
export function clock(ms: number | null) {
  if (ms == null) return "—";
  const secs = Math.floor(ms / 1000), mins = Math.floor(secs / 60);
  return `${mins >= 60 ? Math.floor(mins / 60) + ":" + two(mins % 60) : mins}:${two(secs % 60)}`;
}
export function tokens(n: number) {
  if (n < 1000) return String(n);
  const scale = n >= 1e6 ? 1e6 : 1e3;
  return `${Number((n / scale).toFixed(n >= 100 * scale ? 0 : 1))}${scale === 1e6 ? "M" : "K"}`;
}

import type { SubagentNode, ToolCallView, TrajectoryHotspot, TrajectoryStep } from "../../../shared/contracts/models";

export function failed(step: TrajectoryStep) {
  return !!step.error || step.status === "error" || step.status === "failed";
}

// As in the reference query language, incomplete fields stay ordinary text.
export function compileQuery(text: string, tools?: ReadonlyMap<string, ToolCallView>) {
  const terms = text.toLowerCase().trim().split(/\s+/).filter(Boolean).map((token): ((s: TrajectoryStep) => boolean) => {
    if (token === "err:" || token === "error:") return failed;
    if (token === "run:" || token === "running:") return s => s.status === "running";
    if (/^turn:\d+$/.test(token)) return s => s.turn === Number(token.slice(5));
    if (/^kind:.+/.test(token)) return s => s.kind.toLowerCase() === token.slice(5);
    if (/^tool:.+/.test(token)) return s => (s.tool ?? (s.kind === "tool" ? s.label : "")).toLowerCase() === token.slice(5);
    const tok = /^tok([<>])(\d+(?:\.\d+)?)(k|m)?$/.exec(token);
    const duration = /^([<>])(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(token);
    const match = tok ?? duration;
    if (match) {
      const unit = match[3];
      const multiplier = tok ? unit === "m" ? 1e6 : unit === "k" ? 1000 : 1 : unit === "m" ? 60000 : unit === "ms" ? 1 : 1000;
      const n = Number(match[2]) * multiplier;
      return s => {
        const value = tok ? s.tokens : s.durationMs;
        return match[1] === ">" ? value > n : value < n;
      };
    }
    return s => {
      const tool = tools?.get(s.id);
      return `${s.label} ${s.tool ?? ""} ${s.error?.slice(0, 200) ?? ""} ${tool?.summary ?? ""} ${tool?.argsPreview ?? ""}`.toLowerCase().includes(token);
    };
  });
  return (step: TrajectoryStep) => terms.every(matches => matches(step));
}

export function wave(steps: TrajectoryStep[], columns: number, metric: "durationMs" | "tokens" | "errors") {
  if (!steps.length) return "";
  const size = Math.max(1, Math.min(columns, steps.length));
  const buckets = Array.from({ length: size }, () => 0);
  steps.forEach((step, i) => {
    buckets[Math.floor(i * size / steps.length)] += metric === "errors" ? Number(failed(step)) : step[metric];
  });
  const peak = Math.max(1, ...buckets);
  return buckets.map(n => "▁▂▃▄▅▆▇█"[Math.round(7 * n / peak)]).join("");
}

// Preserve the unfiltered index for the ruler. A click on a compressed column
// selects the first *visible* step in it, not the first step of the session.
export function projectMatches(steps: TrajectoryStep[], matches: (step: TrajectoryStep) => boolean, width: number) {
  const rows: TrajectoryStep[] = [];
  const columns: number[] = [];
  const targets = new Map<number, number>();
  const size = Math.max(1, Math.min(width, steps.length));
  steps.forEach((step, i) => {
    if (!matches(step)) return;
    const column = Math.floor(i * size / steps.length);
    if (!targets.has(column)) targets.set(column, rows.length);
    columns.push(column);
    rows.push(step);
  });
  return { rows, columns, targets };
}

// The host groups the full session by (kind, tool or label). The filtered
// ledger needs the same key, but totals and jump targets local to that view.
export function aggregate(steps: TrajectoryStep[]) {
  const groups = new Map<string, TrajectoryHotspot & { first: number }>();
  steps.forEach((s, i) => {
    const key = s.tool ?? s.label;
    const id = `${s.kind}:${key}`;
    let group = groups.get(id);
    if (!group) {
      group = { key, kind: s.kind, count: 0, totalMs: 0, totalTokens: 0, errorCount: 0, first: i };
      groups.set(id, group);
    }
    group.count++;
    group.totalMs += s.durationMs;
    group.totalTokens += s.tokens;
    if (failed(s)) group.errorCount++;
  });
  return [...groups.values()];
}

export function traceLayout(rows: number, full: boolean, editing: boolean, hasSteps: boolean, inspect: boolean, expanded: boolean) {
  const header = full && rows >= 4;
  const footer = rows >= 6;
  const band = rows >= (full ? 10 : 7) && hasSteps;
  const gap = full && rows >= 22 ? 1 : 0;
  const body = Math.max(1, rows - 1 - Number(header) - Number(footer) - Number(editing) - 2 * Number(band) - 2 * gap);
  const detail = !inspect || body < 3 ? 0 : expanded ? body - (full && body >= 7 ? 3 : 1) : Math.min(full ? 6 : 4, Math.max(1, Math.floor(body / 2)));
  return { header, footer, band, gap, detail, list: body - detail };
}

export function detailPage(length: number, rows: number, before: number, delta: number) {
  const limit = Math.max(0, length - rows);
  return Math.min(limit, Math.max(0, Math.min(before, limit) + delta * Math.max(1, rows - 1)));
}

export function seekStep(steps: TrajectoryStep[], current: number, by: -1 | 1, turn: boolean) {
  for (let i = current + by; i >= 0 && i < steps.length; i += by) {
    if (turn ? steps[i].turn !== steps[i - 1]?.turn : failed(steps[i])) return i;
  }
  return current;
}

// There is no child event log in the wire model. Attribute a parent call only
// by an exact child id or an unambiguous child name; never by timing or role.
export function agentAnchors(agents: SubagentNode[], steps: TrajectoryStep[], tools: ReadonlyMap<string, ToolCallView>) {
  const byStep = new Map<string, string>();
  const byAgent = new Map<string, TrajectoryStep>();
  if (agents.length) for (const step of steps) {
    if (step.tool !== "subagent" && step.tool !== "subagent_fork") continue;
    const call = tools.get(step.id);
    if (!call) continue;
    const result = call.resultMeta, args = call.metadata;
    const id = result && typeof result === "object" && !Array.isArray(result) ? result.agentId ?? result.sessionId : undefined;
    const name = args && typeof args === "object" && !Array.isArray(args) ? args.name : undefined;
    const matches = agents.filter(agent => typeof id === "string" ? agent.id === id : !!name && agent.name === name);
    if (matches.length !== 1) continue;
    byStep.set(step.id, matches[0].id);
    if (!byAgent.has(matches[0].id)) byAgent.set(matches[0].id, step);
  }
  return { byStep, byAgent };
}

export function descendants(agents: SubagentNode[], id: string) {
  const seen = new Set([id]);
  const children = new Map<string, string[]>();
  for (const agent of agents) {
    if (!agent.parentId) continue;
    const siblings = children.get(agent.parentId) ?? [];
    siblings.push(agent.id);
    children.set(agent.parentId, siblings);
  }
  for (const parent of seen) for (const child of children.get(parent) ?? []) seen.add(child);
  return agents.filter(agent => seen.has(agent.id));
}

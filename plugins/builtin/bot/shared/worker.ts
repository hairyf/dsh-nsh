// Adapted from DS Bot a6b1ddc, worker-settings.js, worker-effort.js and rest-hours.js (Apache-2.0).
import type { Member, Routing, Target, Team } from "./api";

export type Mode = NonNullable<Routing["workMode"]>;
export type WorkerProfile = {
  id: string;
  name: string;
  model: string;
  effort?: string;
  description: string;
  agentPreset?: string;
};
export type WorkerChange =
  | { model: string | null; effort?: string | null }
  | { add: WorkerProfile }
  | { edit: WorkerProfile }
  | { remove: string };
export type ModeResult = {
  switched: { id: string; name: string }[];
  skipped: { name: string; reason: string }[];
  superseded?: boolean;
};
export type WorkerChoice = { profile?: string; model?: string; effort?: string | null };
export type Worker = {
  id: string;
  botId: string;
  roomId?: string;
  title: string;
  look?: { shape: string; color: string };
  workDir?: string;
  parentSessionId?: string;
  parentTurn?: number;
  resultSessionId?: string;
  resultTurn?: number | null;
  delivery?: string;
  batchClosed?: boolean;
  model: string;
  effort?: string;
  profile?: string;
  revision: number;
  status: string;
  startedAt?: number;
  updatedAt: number;
  finishedAt?: number;
  hasOlder?: boolean;
  pending?: number;
  report?: {
    summary: string;
    gap?: string;
    artifacts?: string;
    verification?: string;
    askRouter?: boolean;
    errors?: number;
  };
};
export type WorkerStep = {
  role: string;
  text: string;
  note?: string;
  target?: string;
  ok?: boolean;
};

export function workerBelongsTo(target: Target, worker: Worker) {
  return target.kind === "room"
    ? worker.roomId === target.id && !!target.members?.includes(worker.botId)
    : target.kind === "bot" && !worker.roomId && worker.botId === target.id;
}

export const waiting = (w: Worker) => w.status === "needs_input" || w.status === "blocked";
export const pending = (w: Worker) =>
  waiting(w) || ["queued", "starting", "running", "stopping"].includes(w.status);
export const asksUser = (w: Worker) => waiting(w) && !w.report?.askRouter;

// DS Bot a6b1ddc transcript-compaction.js: a synthesized answer replaces a
// receipt except when the user still needs to see a failure or incomplete work.
export function visibleWorkerReceipt(w: Worker) {
  if (!w.report || waiting(w)) return false;
  if (!w.delivery || w.delivery === "direct") return true;
  if (["failed", "needs_verification", "stopped"].includes(w.status)) return true;
  const combined = w.delivery === "synthesize" || (w.delivery === "aggregate" && w.batchClosed);
  return w.status === "partial" && (!combined || (w.report.errors ?? 0) > 0);
}

// worker-model.js: accept only a list of paths. A report written in prose
// remains readable even if its last word happens to be a filename.
export function reportFiles(artifacts?: string) {
  const files = new Set<string>();
  for (const part of (artifacts ?? "").split(/[\n,;]+/)) {
    const entry = part.trim().replace(/^[-*]\s+/, "");
    if (!entry) continue;
    const quoted = /^`(.*)`$/.exec(entry);
    const path = quoted?.[1] ?? entry;
    if (
      !/^(?:[A-Za-z]:)?[^\n:*?"<>|]*[^\s/\\:*?"<>|.]\.[A-Za-z0-9]{1,8}$/.test(path) ||
      /^\w+:\/\//.test(path) ||
      (!quoted && /^[^/\\]*\s/.test(path))
    )
      return [];
    files.add(path);
  }
  return [...files];
}

export function workerHistory(lines: WorkerStep[], worker: Worker) {
  const running = worker.status === "running" || worker.status === "starting";
  const run = lines.findLastIndex((line) => line.role === "request");
  const story = lines.filter(
    (line, index) => !running || index < run || line.role !== "tool" || line.ok !== undefined,
  );
  const last = story.at(-1);
  if (last?.role === "answer" && worker.report?.summary?.includes(last.text)) story.pop();
  const groups: (WorkerStep | { role: "tools"; steps: WorkerStep[] })[] = [];
  for (const line of story) {
    const prev = groups.at(-1);
    if (line.role !== "tool") groups.push(line);
    else if (prev && "steps" in prev) prev.steps.push(line);
    else groups.push({ role: "tools", steps: [line] });
  }
  return groups;
}

// Alpha.1 and alpha.2 still use per-Bot Code mode and full workerConfig writes.
export function teamRouting(team: Team) {
  const version = team.releaseNotes?.current;
  if (!version)
    return team.prefs?.defaultWorkMode !== undefined || team.prefs?.restHours !== undefined;
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-alpha\.(\d+))?/.exec(version);
  if (!match) return false;
  const [, major, minor, patch, alpha] = match;
  return (
    Number(major) > 0 ||
    Number(minor) > 5 ||
    (Number(minor) === 5 && (Number(patch) > 0 || !alpha || Number(alpha) >= 5))
  );
}

export function restChoices(hours: number) {
  return [...new Set([0, 4, 8, 24, 72, hours])].sort((a, b) => a - b);
}

export function workerLabel(team: Team, ref = "", effort?: string) {
  const model = team.models?.find((item) => item.ref === ref);
  const name =
    ref.startsWith("local-") && ref.endsWith("/default")
      ? (model?.providerName ?? model?.provider)
      : model?.name;
  const level =
    effort && (model?.reasoning?.efforts?.find((item) => item.id === effort)?.name ?? effort);
  return [name || ref, level].filter(Boolean).join(" · ");
}

export function workerSelection(team: Team, bot: Member, choice: WorkerChoice) {
  const config = team.prefs?.workerConfig;
  const profile = config?.profiles?.find((item) => item.id === choice.profile);
  const primary = bot.model ?? bot.appliedModel;
  const model =
    profile?.model ?? choice.model ?? bot.workerModel ?? config?.defaultModel ?? primary ?? "";
  if (choice.effort !== undefined) return { model, effort: choice.effort };
  if (profile) return { model, effort: profile.effort };
  if (model && model === config?.defaultModel) return { model, effort: config.defaultEffort };
  return { model, effort: model && model === primary ? bot.effort : undefined };
}

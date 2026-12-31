// Adapted from DS Bot a6b1ddc, worker-settings.js, worker-effort.js and rest-hours.js (Apache-2.0).
import type { Member, Routing, Team } from "./api";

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
  };
};
export type WorkerStep = {
  role: string;
  text: string;
  note?: string;
  target?: string;
  ok?: boolean;
};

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

// DS-Bot e818174f1: client/bot-draft.js and shared/mentions.js.
import { badges } from "./badges.ts";
import type { Routing, Team } from "./api";

export function modelChoices(team: Team, engine = "") {
  return (team.models ?? []).filter(
    (m) => (m.ref.startsWith("local-") ? m.ref.split("/")[0] : "") === engine,
  );
}
export function taken(team: Team, name: string) {
  return team.bots.some((b) => b.name.toLowerCase() === name.trim().toLowerCase());
}
type Translate = (zh: string, en: string) => string;

export type Workspace = { workDir: string; extraDirs: string[] };
export type Look = { shape: string; color: string };
export type Engine = { model: string; effort?: string | null };

export function freshName(roster: Team, base = "New Bot") {
  const taken = new Set(roster.bots.map((bot) => bot.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let index = 2;
  while (taken.has(`${base.toLowerCase()} ${index}`)) index += 1;
  return `${base} ${index}`;
}

// The form starts on the team default model from settings when it is served, then
// the DSH default, else the first one. A local agent is never a start: it is chosen.
export function startModel(roster: Team) {
  const usable = modelChoices(roster).filter((model) => model.needsKey !== true);
  return (
    (
      usable.find((model) => model.ref === roster.prefs?.defaultBotModel) ??
      usable.find((model) => model.ref === roster.defaultModel) ??
      usable[0]
    )?.ref ?? ""
  );
}

export const ALL_WORDS = ["all", "everyone", "所有人", "全体"];
export const USER_NAMES = ["user", "you"];
// What a Bot may be named: something "@" can call without a second reading.
export function nameProblem(name: string) {
  const text = String(name ?? "").trim();
  if (text === "") return "A Bot needs a name";
  if (/[@`\r\n]/.test(text)) return "A Bot name cannot contain @, ` or a line break";
  if (ALL_WORDS.includes(text.toLowerCase()))
    return `"${text}" calls everyone in a group, so it cannot be a Bot name`;
  if (USER_NAMES.includes(text.toLowerCase()))
    return `"${text}" stands for the user in a chat, so it cannot be a Bot name`;
  return undefined;
}

export function nameError(team: Team, name: string, t: Translate) {
  const text = name.trim();
  const problem = nameProblem(name);
  if (!problem)
    return taken(team, text)
      ? t(`已经有叫 ${text} 的 Bot 了`, `A Bot named ${text} already exists`)
      : "";
  if (!text) return t("Bot 需要名字", "A Bot needs a name");
  if (/[@`\r\n]/.test(text)) return t("Bot 名字里不能有 @、` 或换行", problem);
  if (ALL_WORDS.includes(text.toLowerCase()))
    return t(`「${text}」在群里表示所有人，不能用作 Bot 名字`, problem);
  return t(`「${text}」在对话里表示用户本人，不能用作 Bot 名字`, problem);
}
type BotDraft = Workspace &
  Routing &
  Engine & {
    name: string;
    look: Look;
    image?: string;
    brief?: string;
    role: string;
    instructions: string;
    agentPreset?: string | null;
    ownLook?: boolean;
    sectionId?: string;
  };
type BotPayload = Partial<Omit<BotDraft, "look" | "image" | "ownLook">> & {
  name: string;
  color: string;
  avatar: { shape: string; image?: string };
};
const isLocalRoute = (model: string) => model.startsWith("local-");
export function agentAvatar(route: string) {
  const base = route.split("@")[0];
  const id = base.startsWith("local-acp-") ? "local-acp-custom" : base;
  return Object.hasOwn(badges, id) ? { image: badges[id] } : undefined;
}
// A chosen model is always sent: the host fixes it on the Bot at creation.
// An omitted Agent preset inherits the team default; null opts out of inheritance.
export function createPayload({
  name,
  look,
  image,
  model,
  effort,
  brief,
  role,
  instructions,
  workDir,
  extraDirs,
  agentPreset,
  workMode,
  workerModel,
  defaultWorkMode,
  ownLook = false,
  sectionId,
}: BotDraft & { defaultWorkMode?: Routing["workMode"] }) {
  // An abot with no character of its own starts with its engine's badge.
  const badge =
    !image && !ownLook && isLocalRoute(model)
      ? agentAvatar(String(model).split("/")[0])
      : undefined;
  const payload: BotPayload = {
    name,
    color: look.color,
    avatar: image
      ? { shape: look.shape, image }
      : badge !== undefined
        ? { shape: look.shape, image: badge.image }
        : { shape: look.shape },
  };
  if (model) payload.model = model;
  if (effort !== undefined) payload.effort = effort;
  if (brief) payload.brief = brief;
  const cleanRole = String(role ?? "").trim();
  if (cleanRole) payload.role = cleanRole;
  const cleanInstructions = String(instructions ?? "").trim();
  if (cleanInstructions) payload.instructions = cleanInstructions;
  const cleanWorkDir = String(workDir ?? "").trim();
  if (cleanWorkDir) payload.workDir = cleanWorkDir;
  const seenExtras = new Set(cleanWorkDir ? [cleanWorkDir] : []);
  const cleanExtraDirs = [];
  for (const dir of extraDirs ?? []) {
    const clean = String(dir ?? "").trim();
    if (!clean || seenExtras.has(clean)) continue;
    seenExtras.add(clean);
    cleanExtraDirs.push(clean);
  }
  if (cleanExtraDirs.length > 0) payload.extraDirs = cleanExtraDirs;
  if (agentPreset !== undefined) payload.agentPreset = agentPreset;
  if (!isLocalRoute(model)) {
    if (workMode) payload.workMode = workMode;
    if ((workMode ?? defaultWorkMode) === "router" && workerModel) {
      payload.workMode = "router";
      payload.workerModel = workerModel;
    }
  }
  if (sectionId) payload.sectionId = sectionId;
  return payload;
}

export function groupDraft(team: Team, ids: string[], chosen: string, title: string) {
  const available = new Set(team.bots.map((b) => b.id));
  const members = [...new Set(ids)].filter((id) => available.has(id));
  if (members.length < 2) return null;
  const admin = members.includes(chosen) ? chosen : members[0];
  const name = title.trim();
  return {
    ...(name ? { name } : {}),
    members: [admin, ...members.filter((id) => id !== admin)],
    admin,
    greet: true,
  };
}

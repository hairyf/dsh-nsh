// Copyright 2026 Fei2411 and the DS Bot contributors. Apache-2.0.
// Copied from DS Bot e818174f1; TypeScript types and native selector rows for NSH.
import type { Member, Team, Reasoning, Target, botApi } from "../../shared/api.ts";
import { agentAvatar, modelChoices } from "../../shared/creation.ts";
import type { Translate } from "../contracts";
import type { ConversationChoice } from "../../../../../client/app/ui/palette";
type Model = NonNullable<Team["models"]>[number];
type Permission = NonNullable<Team["permissions"]>["options"][number];
// shared/agent-routes.js and client/bot-draft.js: use the same badge assets as creation.
const isLocalRoute = (ref?: string) => agentAvatar(routeOf(ref)) !== undefined;
export const routeOf = (ref?: string) => String(ref ?? "").split("/")[0];

// The engine route a model ref runs on: the CLI route for a local agent, or undefined
// for DS Bot's built-in model loop.
export const engineOfRef = (ref?: string) => (isLocalRoute(ref) ? routeOf(ref) : undefined);

export function botEngineOf(bot: Member) {
  if (typeof bot?.engine === "string" && bot.engine !== "" && bot.engine !== "dsh")
    return bot.engine;
  return engineOfRef(bot?.model ?? bot?.appliedModel);
}

// True when picking `targetRef` moves `bot` between built-in models and a local CLI,
// or from one local CLI to another.
export function isEngineSwitch(bot: Member, targetRef: string) {
  if (!targetRef) return false;
  return botEngineOf(bot) !== engineOfRef(targetRef);
}

// A Bot that wears its old CLI's logo changes it along; a picture of its own stays.
export function avatarAfter(
  bot: Member,
  target: string,
): Record<string, NonNullable<Member["avatar"]> | null> {
  const currentEngine = botEngineOf(bot);
  const worn = currentEngine === undefined ? undefined : agentAvatar(currentEngine)?.image;
  if (worn === undefined || bot.avatar?.image !== worn) return {};
  const { image: _worn, ...rest } = bot.avatar;
  const logo = isLocalRoute(target) ? agentAvatar(routeOf(target))?.image : undefined;
  if (logo !== undefined) return { avatar: { ...rest, image: logo } };
  return { avatar: Object.keys(rest).length > 0 ? rest : null };
}

// The updateBot patch that moves a Bot across engines (model <-> CLI or CLI A <-> CLI B).
export const engineSwitchPatch = (bot: Member, target: string) => ({
  model: target,
  effort: null,
  changeEngine: true,
  ...avatarAfter(bot, target),
});

// client/model-menu.js
export function currentModel(bot: Member, roster: Team) {
  const fallbackModel = roster.defaultModel;
  const inherited =
    !bot.model &&
    !bot.appliedModel &&
    (roster.models ?? []).some(
      (model) => model.ref === fallbackModel && !model.needsKey && !isLocalRoute(model.ref),
    );
  return bot.model ?? bot.appliedModel ?? (inherited ? fallbackModel : undefined) ?? "";
}
export function groupModels(models: Model[]) {
  const groups = new Map<string, Model[]>();
  for (const model of models ?? []) {
    const provider = model.provider ?? model.providerName ?? model.ref.split("/")[0];
    if (!groups.has(provider)) groups.set(provider, []);
    groups.get(provider)!.push(model);
  }
  const names = new Map<string, number>();
  for (const [provider, list] of groups) {
    const name = list[0].providerName ?? provider;
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  return [...groups].map(([provider, list]) => {
    const name = list[0].providerName ?? provider;
    return [names.get(name)! > 1 ? `${name} (${provider})` : name, list] as const;
  });
}

const EFFORT_RANK = new Map(
  ["off", "none", "minimal", "low", "medium", "high", "xhigh", "max"].map((id, rank) => [id, rank]),
);

function orderedEfforts(efforts: Reasoning["efforts"]) {
  if (efforts.length < 2) return efforts;
  const rankOf = (effort: { id: string }) =>
    EFFORT_RANK.get(
      String(effort?.id ?? "")
        .trim()
        .toLowerCase(),
    );
  if (!efforts.some((effort) => rankOf(effort) !== undefined)) return efforts;
  return efforts
    .map((effort, index) => ({ effort, index, rank: rankOf(effort) }))
    .sort((a, b) => {
      if (a.rank !== undefined && b.rank !== undefined) return a.rank - b.rank || a.index - b.index;
      if (a.rank !== undefined) return -1;
      if (b.rank !== undefined) return 1;
      return a.index - b.index;
    })
    .map((entry) => entry.effort);
}

// client/agent-cards.js: local CLI discovery, profile labels and default model fallback.
export type Agent = {
  route: string;
  name: string;
  displayName?: string;
  signedIn?: boolean | null;
  signIn?: string;
  available?: boolean;
  version?: string;
  command?: string;
  args?: string[];
};
export type Agents = { detected: Agent[]; profiles?: Agent[]; custom: Agent[] };

export function localAgents(view: Agents): Agent[] {
  const profiles = (view.profiles ?? [])
    .filter((profile) => profile.available !== false)
    .map((profile) => ({ ...profile, name: profile.displayName ?? profile.name }));
  return [
    ...view.detected,
    ...profiles,
    ...view.custom
      .filter((agent) => agent.available !== false)
      .map((agent) => ({ ...agent, signedIn: null })),
  ];
}
// Models offered under one local CLI route: whatever the host already knows for it,
// falling back to its CLI default so the user can pick immediately before probing finishes.
function localAgentModelsFor(rosterModels: Team["models"], agent: Agent): Model[] {
  const list = (rosterModels ?? []).filter((model) => routeOf(model.ref) === agent.route);
  if (list.length > 0) return list;
  return [
    {
      ref: `${agent.route}/default`,
      id: "default",
      name: "CLI default",
      provider: agent.route,
      providerName: agent.name,
    },
  ];
}

// Keeps the Bot's current local CLI visible while the async local-agents scan is still in flight,
// and appends any already-registered CLI routes present in roster.models.
function mergeLocalAgents(agents: Agent[], rosterModels: Team["models"], currentEngine?: string) {
  const seen = new Set<string>();
  const out: Agent[] = [];
  for (const agent of agents ?? []) {
    if (!agent?.route || seen.has(agent.route)) continue;
    seen.add(agent.route);
    out.push(agent);
  }
  const fallbackRoutes = new Map<string, Agent>();
  for (const model of rosterModels ?? []) {
    const route = routeOf(model?.ref);
    if (!isLocalRoute(model?.ref) || seen.has(route) || fallbackRoutes.has(route)) continue;
    fallbackRoutes.set(route, { route, name: model.providerName ?? route, signedIn: null });
  }
  if (
    currentEngine &&
    isLocalRoute(currentEngine) &&
    !seen.has(currentEngine) &&
    !fallbackRoutes.has(currentEngine)
  ) {
    fallbackRoutes.set(currentEngine, {
      route: currentEngine,
      name: currentEngine,
      signedIn: null,
    });
  }
  for (const entry of fallbackRoutes.values()) out.push(entry);
  return out;
}

export function modelOptions(
  team: Team,
  mode: { engine?: string; allEngines?: boolean; inherit?: boolean | string; value?: string },
  t: Translate,
  agents: Agent[] = [],
): ConversationChoice[] {
  const list = modelChoices(team, mode.engine);
  if (mode.allEngines) {
    const merged = mergeLocalAgents(agents, team.models, engineOfRef(mode.value));
    for (const agent of merged) list.push(...localAgentModelsFor(team.models, agent));
  } else if (mode.engine && !list.length && isLocalRoute(mode.engine)) {
    list.push(...localAgentModelsFor(team.models, { route: mode.engine, name: mode.engine }));
  }
  const rows: ConversationChoice[] = groupModels(list).flatMap(([provider, items]) =>
    items.map((model) => ({
      id: model.ref,
      provider,
      label:
        model.id === "default" && isLocalRoute(model.ref)
          ? t("CLI 默认", "CLI default")
          : model.name || model.ref,
      description: model.needsKey ? t("需要 API 密钥", "Needs an API key") : model.ref,
      disabled: model.needsKey === true,
      keywords: [model.ref, model.provider ?? ""],
    })),
  );
  if (typeof mode.inherit === "string") rows.unshift({ id: "", label: mode.inherit });
  else if (mode.inherit && rows.length)
    rows.unshift({ id: "", label: t("跟随 DSH", "Use DSH default") });
  return rows;
}
// client/model-menu.js: an unsupported saved pick falls back to the model's default.
export function currentEffort(reasoning: Reasoning | null | undefined, value: string) {
  if (reasoning === undefined) return value;
  const picked = reasoning?.efforts?.some((effort) => effort.id === value) ? value : undefined;
  return picked ?? reasoning?.defaultEffort ?? "";
}
export function effortOptions(
  reasoning: Reasoning | null | undefined,
  t: Translate,
): ConversationChoice[] {
  const levels = orderedEfforts(reasoning?.efforts ?? []);
  if (!levels.length) return [];
  const current = levels.find((level) => level.id === reasoning?.defaultEffort);
  const label = t("默认", "Default");
  return [
    { id: "", label: current ? label + " · " + (current.name || current.id) : label },
    ...levels.map((level) => ({ id: level.id, label: level.name || level.id })),
  ];
}
// client/permission-picker.js
const DANGER = new Set(["danger-full-access"]);

export const presetDanger = (value: string) => DANGER.has(value);
// Keep non-danger presets in catalog order and group danger presets after a divider.
export function orderedPermissionOptions(options: Permission[] = []) {
  const safe = [];
  const danger = [];
  for (const option of options) {
    if (presetDanger(option.value)) danger.push(option);
    else safe.push(option);
  }
  return { safe, danger };
}

export function permissionOptions(
  catalog: Team["permissions"],
  room: boolean,
  saved: string,
  t: Translate,
): ConversationChoice[] {
  const LABELS: Record<string, string> = {
    "read-only": t("仅可查看", "Read only"),
    "workspace-write": t("工作区内修改", "Workspace"),
    "danger-full-access": t("完全权限", "Full access"),
    review: t("替我审批", "Review for me"),
  };
  const DESCRIPTIONS: Record<string, string> = {
    "read-only": t("只读文件；任何修改都需审批。", "Read files only; changes require approval."),
    "workspace-write": t(
      "可修改工作区内文件；超出范围需你审批。",
      "Edit inside the workspace; wider access asks you.",
    ),
    review: t(
      "工作区内可修改，超出范围由模型先审；不确定时问你。",
      "Workspace access with model review; uncertain cases ask you.",
    ),
    "danger-full-access": t(
      "直接修改文件并运行命令，不再询问。",
      "Edit files and run commands without asking.",
    ),
  };
  const { safe, danger } = orderedPermissionOptions(catalog?.options);
  const rows: ConversationChoice[] = [...safe, ...danger].map((option) => ({
    id: option.value,
    label: LABELS[option.value] ?? option.name ?? option.value,
    description: DESCRIPTIONS[option.value] ?? option.description,
  }));
  if (room && (saved || rows.length))
    rows.unshift({ id: "", label: t("使用各成员的权限", "Use individual permissions") });
  return rows;
}

export type Selection = "model" | "permission" | "effort";
export type Warning = { title: string; body: string };
// client/bot-draft.js runModeNotes. Do not infer a CLI login state from its model list.
function runModeNotes(bot: Member, roster: Team, target: string, t: Translate, agent?: Agent) {
  const groups = (roster.rooms ?? []).filter((room) => room.members?.includes(bot.id)).length;
  const notes = [
    groups === 0
      ? t(
          "下次对话前，单聊会交接上下文并开始新分段。",
          "Its own chat starts a new part with a handoff before the next turn.",
        )
      : t(
          `下次对话前，单聊和 ${groups} 个群聊会分别交接上下文并开始新分段。`,
          `Its own chat and ${groups} group chats each start a new part with a handoff before the next turn.`,
        ),
  ];
  notes.push(
    t(
      "历史消息仍可查看，记忆和指令不变。",
      "Earlier messages stay readable. Its memory and instructions stay the same.",
    ),
  );
  if (!isLocalRoute(target)) return notes;
  if ((bot.capabilities ?? []).length > 0)
    notes.push(
      t(
        "本地代理无法使用共享的 MCP 服务和技能。",
        "Its shared MCP servers and skills do not reach a local agent.",
      ),
    );
  if (agent?.signedIn === false)
    notes.push(
      t(
        `${agent.name} 还没登录。先登录，否则它的回复会失败。`,
        `${agent.name} is not signed in. Sign in first, or its turns fail.`,
      ),
    );
  if (bot.private === true)
    notes.push(
      t(
        "私有机器人的隐私规则不覆盖本地代理的工具。",
        "The privacy rules of a private Bot do not cover the tools of a local agent.",
      ),
    );
  return notes;
}
export async function saveSelection({
  kind,
  agent,
  value,
  target,
  team,
  api,
  active,
  ask,
  t,
}: {
  kind: Selection;
  agent?: Agent;
  value: string;
  target: Target;
  team: Team;
  api: Pick<ReturnType<typeof botApi>, "update">;
  active: () => boolean;
  ask: (warning: Warning) => Promise<boolean>;
  t: Translate;
}) {
  if (!active() || target.kind === "agent") return false;
  const room = target.kind === "room";
  if (kind === "permission") {
    if (!value && !room) return false;
    if (value === (target.permission ?? "")) return true;
    // mobile/src/screens/manage.tsx pickPreset: clearing a shared override can also grant Full access.
    if (!value || presetDanger(value)) {
      const warning = value
        ? {
            title: t("使用完全权限？", "Use Full access?"),
            body: t(
              "直接修改文件并运行命令，不再询问。",
              "Edit files and run commands without asking.",
            ),
          }
        : {
            title: t("关闭共享权限？", "Turn off shared permissions?"),
            body: t(
              "拥有完全权限的成员可以直接修改文件并运行命令，不再询问。",
              "Members with Full access can edit files and run commands without asking.",
            ),
          };
      if (!(await ask(warning)) || !active()) return false;
    }
    await api.update(target, { permission: value || null });
  } else if (room) return false;
  else if (kind === "effort") await api.update(target, { effort: value || null });
  else if (!value) return false;
  else if (isEngineSwitch(target, value)) {
    if (
      !(await ask({
        title: t(`将 ${target.name} 切换至 ${value}？`, `Switch ${target.name} to ${value}?`),
        body: runModeNotes(target, team, value, t, agent).join("\n"),
      })) ||
      !active()
    )
      return false;
    await api.update(target, engineSwitchPatch(target, value));
  } else if (target.model !== value) await api.update(target, { model: value });
  return true;
}

// Adapted from DS Bot a6b1ddc client/settings-intent-model.js (Apache-2.0).
import type { botApi, Member, Team } from "../api";
import { nameProblem } from "../creation";
import type { Control, Setting, Value } from "./catalog";

type Translate = (zh: string, en: string) => string;
type Kind = "room" | "bot";

function fields(
  api: ReturnType<typeof botApi>,
  kind: Kind,
  item: Member,
  controls: Map<string, Control>,
  t: Translate,
) {
  const prefix = kind + ":" + item.id + ":";
  const batch = (endpoint: string) => (patch: Record<string, Value>) => {
    const body: Record<string, Value> = { id: item.id };
    for (const [id, value] of Object.entries(patch)) {
      const field = id.slice(prefix.length);
      body[field] = value === null && (field === "role" || field === "name") ? "" : value;
    }
    return api.call(endpoint, body);
  };
  const profile = batch("update-" + kind);
  const flags = batch("set-flags");
  const own = (
    field: string,
    zh: string,
    en: string,
    spec: Omit<Setting, "name" | "id">,
    save = profile,
  ) => {
    const id = prefix + field;
    if (id.length > 200) return;
    const label = t(zh, en);
    const name = item.name + ": " + en + (en === label ? "" : " (" + label + ")");
    controls.set(id, { spec: { id, name, ...spec }, save });
  };
  const pin = () =>
    own("pinned", "置顶", "Pin", { kind: "switch", value: item.pinned === true }, flags);
  const hide = () =>
    own(
      "hidden",
      "从侧边栏隐藏",
      "Hide from sidebar",
      { kind: "switch", value: item.hidden === true },
      flags,
    );
  return { own, pin, hide, main: batch("set-main") };
}

export function entitySettings(
  controls: Map<string, Control>,
  api: ReturnType<typeof botApi>,
  team: Team,
  t: Translate,
) {
  const mains =
    team.mainBotIds ??
    (team.mainBotId ? [team.mainBotId] : team.bots.filter((bot) => bot.main).map((bot) => bot.id));
  for (const bot of team.bots) {
    if (bot.private || !bot.id || !bot.name) continue;
    const { own, pin, hide, main } = fields(api, "bot", bot, controls, t);
    const model = bot.model ?? bot.appliedModel;
    if (model && !model.startsWith("local-") && (!bot.engine || bot.engine === "dsh"))
      own("model", "模型", "Model", { kind: "model", value: model });
    own("name", "名称", "Name", { kind: "text", value: bot.name });
    own("role", "角色", "Label", { kind: "text", value: bot.role || null, nullable: true });
    const isMain = mains.includes(bot.id);
    if (isMain ? mains.length > 1 && mains.at(-1) === bot.id : !bot.hidden)
      own("main", "主机器人", "Main Bot", { kind: "switch", value: isMain }, main);
    if (bot.id !== (team.mainBotId ?? mains[0])) pin();
    if (!isMain) hide();
  }
  for (const room of team.rooms ?? []) {
    if (!room.id || !room.name) continue;
    const { own, pin, hide } = fields(api, "room", room, controls, t);
    own("name", "群名", "Group name", {
      kind: "text",
      value: room.named ? room.name : null,
      nullable: true,
    });
    if (team.bots.some((bot) => bot.id === room.admin))
      own("mode", "谁来回答", "Who answers", {
        kind: "choice",
        value: room.mode ?? "everyone",
        options: [
          ["admin", t("管理员主导", "Admin leads")],
          ["everyone", t("全体轮流", "Everyone")],
        ],
      });
    pin();
    hide();
  }
}

export function validText(id: string, value: string) {
  if (!value.trim() || value !== value.trim() || /[\r\n]/.test(value)) return false;
  if (id.startsWith("room:")) return value.length <= 60;
  if (id.endsWith(":role")) return value.length <= 24;
  return value.length <= 40 && !nameProblem(value);
}

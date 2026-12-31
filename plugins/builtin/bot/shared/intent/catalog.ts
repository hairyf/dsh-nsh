// Adapted from DS Bot a6b1ddc client/settings-intent-model.js (Apache-2.0).
import type { ExtensionSetting } from "@dsh-nsh/extensions";
import type { DshStore } from "../../../../../client/shared/app-store";
import type { botApi, Team } from "../api";
import { modelChoices } from "../creation";
import { restChoices, teamRouting } from "../worker";
import type { VoiceStatus } from "../live/types";
import { entitySettings, validText } from "./entities";

type Translate = (zh: string, en: string) => string;
type Api = ReturnType<typeof botApi>;
type Host = Pick<DshStore, "settings" | "updateSettings">;
export type Value = string | boolean | number | null;
export type Setting = {
  id: string;
  name: string;
  kind: "switch" | "choice" | "number" | "model" | "text" | "open";
  value?: Value;
  options?: [string, string][];
  min?: number;
  max?: number;
  step?: number;
  nullable?: boolean;
};
type Patch = Record<string, Value>;
export type Control = {
  spec: Setting;
  save?: (change: Patch) => Promise<unknown> | void;
  setting?: ExtensionSetting;
  page?: string;
};
export type Catalog = {
  controls: Map<string, Control>;
  models: { ref: string; name: string }[];
  readOnly: boolean;
};
type Registered = { id: string; setting: ExtensionSetting };
type State = Team & {
  memoryReviewAvailable?: boolean;
  memoryReview?: boolean;
  learningAvailable?: boolean;
  learningEnabled?: boolean;
  prefs?: {
    approvalModel?: string;
    auxiliaryModel?: string;
    memoryReviewModel?: string;
    memoryLimits?: Record<string, number>;
    backgroundAfterSec?: number;
  };
};

export function catalog(
  store: Host,
  api: Api,
  team: State,
  voice: VoiceStatus | undefined,
  extensions: Registered[],
  t: Translate,
): Catalog {
  const controls = new Map<string, Control>();
  const add = (spec: Setting, save: Control["save"], setting?: ExtensionSetting) =>
    controls.set(spec.id, { spec, save, setting });
  const saveBot = (patch: Patch) => {
    if (patch.restHours !== undefined) patch.restHours = Number(patch.restHours);
    const limits: Record<string, Value> = {};
    for (const id of Object.keys(patch)) {
      if (!id.startsWith("memory-limit-")) continue;
      limits[id.slice("memory-limit-".length)] = patch[id];
      delete patch[id];
    }
    return api.call(
      "set-prefs",
      Object.keys(limits).length ? { ...patch, memoryLimits: limits } : patch,
    );
  };
  const saveVoice = (patch: Patch) => api.call("voice-config", patch);
  const local = store.settings();
  const saveLocal = (patch: Patch) => {
    if (!store.updateSettings(patch)) throw Error("Could not save preferences");
  };
  const models = modelChoices(team)
    .filter((m) => !m.needsKey && m.ref.length > 0 && m.ref.length <= 200)
    .map(({ ref, name }) => ({ ref, name: typeof name === "string" ? name : ref }));
  const prefs = team.prefs ?? {};
  if (models.length) {
    for (const [id, name] of [
      ["defaultBotModel", t("新机器人的默认模型", "Default model for new Bots")],
      ["approvalModel", t("审批模型", "Approval model")],
      ["auxiliaryModel", t("辅助任务模型", "Auxiliary tasks model")],
      ["memoryReviewModel", t("记忆回顾模型", "Memory review model")],
    ] as const) {
      if (id === "memoryReviewModel" && !team.memoryReviewAvailable) continue;
      add({ id, name, kind: "model", value: prefs[id] || null, nullable: true }, saveBot);
    }
  }
  if (teamRouting(team)) {
    add(
      {
        id: "defaultWorkMode",
        name: t("新机器人的工作模式", "New Bots: work mode"),
        kind: "choice",
        value: prefs.defaultWorkMode ?? "direct",
        options: [
          ["direct", t("直接执行", "Work directly")],
          ["router", t("路由模式", "Router")],
        ],
      },
      saveBot,
    );
    const hours = prefs.restHours ?? 8;
    add(
      {
        id: "restHours",
        name: t(
          "休息后开启新对话段（小时，0 为关闭）",
          "New part after a break (hours, 0 for off)",
        ),
        kind: "choice",
        value: String(hours),
        options: restChoices(hours).map((n) => [String(n), n === 0 ? t("关闭", "Off") : String(n)]),
      },
      saveBot,
    );
  }
  add(
    {
      id: "backgroundAfterSec",
      name: t("命令转入后台前的等待秒数", "Background commands after (seconds)"),
      kind: "number",
      min: 0,
      max: 600,
      step: 1,
      value: prefs.backgroundAfterSec ?? 5,
    },
    saveBot,
  );
  if (team.memory !== false) {
    for (const [scope, name, initial] of [
      ["group", t("群组记忆容量", "Group memory size"), 12000],
      ["bot", t("机器人记忆容量", "Bot memory size"), 8000],
      ["team", t("团队记忆容量", "Team memory size"), 4000],
    ] as const) {
      add(
        {
          id: "memory-limit-" + scope,
          name,
          kind: "number",
          min: 1000,
          max: 200000,
          step: 1000,
          value: prefs.memoryLimits?.[scope] ?? initial,
        },
        saveBot,
      );
    }
    add(
      {
        id: "memoryAutoRecall",
        name: t("自动回忆", "Auto recall"),
        kind: "switch",
        value: prefs.memoryAutoRecall !== false,
      },
      saveBot,
    );
    if (team.memoryReviewAvailable)
      add(
        {
          id: "memoryReview",
          name: t("记忆回顾", "Memory review"),
          kind: "switch",
          value: team.memoryReview === true,
        },
        saveBot,
      );
  }
  if (team.learningAvailable)
    add(
      {
        id: "learning",
        name: t("学习", "Learning"),
        kind: "switch",
        value: team.learningEnabled === true,
      },
      saveBot,
    );

  add(
    {
      id: "colorScheme",
      name: t("界面主题", "Theme"),
      kind: "choice",
      value: local.colorScheme,
      options: [
        ["system", t("跟随系统", "System")],
        ["light", t("浅色", "Light")],
        ["dark", t("深色", "Dark")],
      ],
    },
    saveLocal,
  );
  add(
    {
      id: "chatTextSize",
      name: t("聊天字号", "Chat text size"),
      kind: "choice",
      value: local.chatTextSize,
      options: [
        ["compact", t("小", "Small")],
        ["normal", t("标准", "Normal")],
        ["large", t("大", "Large")],
      ],
    },
    saveLocal,
  );
  for (const [id, name] of [
    ["hardwareEnterSends", t("按 Enter 发送", "Enter to send")],
    ["smoothStreaming", t("平滑输出", "Smooth streaming")],
    ["thinkingFold", t("折叠思考过程", "Collapse thinking")],
    ["turnUsageRow", t("显示每轮用量", "Show turn usage")],
  ] as const)
    add({ id, name, kind: "switch", value: local[id] }, saveLocal);

  if (voice?.prefs && voice.realtime) {
    const ttsEngine = voice.prefs.ttsEngine;
    if (
      voice.prefs.liveEngine === "cascade" &&
      ttsEngine !== "system" &&
      voice.tts?.[ttsEngine]?.configured
    ) {
      add(
        {
          id: "ttsRate",
          name: t("通话朗读语速", "Call speech rate"),
          kind: "number",
          min: 0.75,
          max: 1.75,
          step: 0.05,
          value: voice.prefs.ttsRate,
        },
        saveVoice,
      );
      const names = voice.tts[ttsEngine].voices ?? [];
      if (names.length)
        add(
          {
            id: "ttsVoice",
            name: t("通话朗读音色", "Call speech voice"),
            kind: "choice",
            value: voice.prefs.ttsVoice,
            options: names.map((name) => [name, name]),
          },
          saveVoice,
        );
    }
    const engineOptions: [string, string][] = [["cascade", t("标准", "Standard")]];
    for (const provider of ["openai", "gemini"] as const) {
      const info = voice.realtime[provider];
      if (!voice.realtime.wsRelay || !info?.configured) continue;
      const label = provider === "openai" ? "OpenAI Realtime" : "Gemini Live";
      engineOptions.push([provider, label]);
      const id = provider === "openai" ? "openaiRealtimeVoice" : "geminiRealtimeVoice";
      if (info.voices?.length)
        add(
          {
            id,
            name: label + t(" 音色", " voice"),
            kind: "choice",
            value: voice.prefs[id],
            options: info.voices.map((v) => [v, v]),
          },
          saveVoice,
        );
    }
    add(
      {
        id: "liveEngine",
        name: t("实时语音引擎", "Live voice engine"),
        kind: "choice",
        value: voice.prefs.liveEngine,
        options: engineOptions,
      },
      saveVoice,
    );
    add(
      {
        id: "liveInputMode",
        name: t("实时语音输入模式", "Live voice input mode"),
        kind: "choice",
        value: voice.prefs.liveInputMode,
        options: [
          ["vad", t("免提", "Hands-free")],
          ["ptt", t("按住说话", "Push to talk")],
        ],
      },
      saveVoice,
    );
  }
  for (const [page, name] of [
    ["workspace", t("团队工作区", "Team workspace")],
    ["models", t("模型和工作会话", "Models and Workers")],
    ["memory", t("记忆与学习", "Memory and learning")],
    ["live", t("语音设置", "Voice settings")],
    ["providers", t("提供商和 API 密钥", "Providers and API keys")],
  ]) {
    const id = "go:" + page;
    controls.set(id, { spec: { id, name, kind: "open" }, page });
  }
  entitySettings(controls, api, team, t);
  for (const { id, setting } of extensions) {
    if (controls.has(id)) continue;
    try {
      const name = setting.title;
      const save = async (patch: Patch) => {
        const value = patch[id];
        if (setting.kind === "switch" && typeof value === "boolean") return setting.set(value);
        if (setting.kind === "choice" && typeof value === "string") return setting.set(value);
        if (setting.kind === "number" && typeof value === "number") return setting.set(value);
        throw Error("Invalid setting");
      };
      const value = setting.get();
      if (setting.kind === "choice") {
        const options: [string, string][] = setting.options.map(([key, label]) => [key, label]);
        add({ id, name, kind: "choice", value, options }, save, setting);
      } else if (setting.kind === "number") {
        const { min, max, step } = setting;
        add({ id, name, kind: "number", value, min, max, step }, save, setting);
      } else if (setting.kind === "switch") add({ id, name, kind: "switch", value }, save, setting);
    } catch {
      // An unavailable extension cannot prevent suggestions for other settings.
    }
  }
  for (const [id, { spec }] of controls) {
    if (
      typeof spec.name !== "string" ||
      spec.options?.some(([key, label]) => typeof key !== "string" || typeof label !== "string") ||
      (spec.kind !== "open" && !accepts(spec, spec.value, models))
    )
      controls.delete(id);
  }
  return { controls, models, readOnly: !!team.readOnly };
}

export function accepts(spec: Setting, value: unknown, models: Catalog["models"]): value is Value {
  if (value === null) return spec.nullable === true;
  switch (spec.kind) {
    case "text":
      return typeof value === "string" && validText(spec.id, value);
    case "switch":
      return typeof value === "boolean";
    case "choice":
      return typeof value === "string" && !!spec.options?.some(([key]) => key === value);
    case "model":
      return models.some((m) => m.ref === value);
    case "number": {
      const { min, max, step } = spec;
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        min == null ||
        max == null ||
        !step ||
        step <= 0 ||
        value < min ||
        value > max
      )
        return false;
      const n = (value - min) / step;
      return Math.abs(n - Math.round(n)) < 1e-8;
    }
    default:
      return false;
  }
}

export async function loadSettings(api: Api) {
  const [team, voice] = await Promise.all([
    api.call<State>("state", { avatars: "ref" }),
    api.call<VoiceStatus>("voice-status", {}).catch(() => undefined),
  ]);
  if (!Array.isArray(team?.bots)) throw Error("Invalid DS Bot team");
  return { team, voice };
}

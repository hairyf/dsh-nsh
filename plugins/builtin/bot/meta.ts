import type { PluginMeta } from "../../../client/inject/types";
export const dsBotMeta: PluginMeta = {
  id: "ds-bot",
  packageName: "ds-bot",
  hostRowId: "bot",
  modeWorkspaceSuffix: "/.dsh/bot/workspace",
  title: { zh: "DS Bot", en: "DS Bot" },
  icon: "chat-plus",
  description: {
    zh: "与当前设备的机器人团队和群组对话",
    en: "Chat with the connected device’s bots and groups",
  },
};

export const metadata = {
  id: "bot",
  order: 5,
  packages: [dsBotMeta],
} as const;

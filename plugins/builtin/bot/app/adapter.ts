import type { AppPluginAdapter } from "../../../../client/inject/app-types";
import { botNotifications, botSessionIds } from "../notice/subscription";
import { dsBotMeta } from "../meta";
import { DsBotRoot, dsBotStartup } from "./index";
import { DsBotIcon } from "./avatar/avatar";
import { dsBotSettings } from "./settings/management";

export const dsBotAppPlugin: AppPluginAdapter = {
  meta: dsBotMeta,
  renderIcon: DsBotIcon,
  mountPoints: ["app.mode", "app.settings"],
  mode: DsBotRoot,
  modeSessionIds: botSessionIds,
  get modeStartup() {
    return dsBotStartup;
  },
  modeSidebarActions: "footer",
  desktopModeSwitch: "titleBar",
  settingsGroupTitle: { zh: "机器人", en: "Bots" },
  settings: dsBotSettings,
  notifications: botNotifications,
  notificationOptions: [
    {
      id: "botReplies",
      title: ["DS Bot 回复", "DS Bot replies"],
      detail: ["机器人发来新回复时通知", "When a bot replies"],
    },
    {
      id: "botGroups",
      title: ["DS Bot 群消息", "DS Bot group messages"],
      detail: ["群聊有新消息时通知", "When a group receives a message"],
    },
  ],
};

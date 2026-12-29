import type { AppPluginAdapter } from "../../../../client/inject/app-types";
import { botNotifications, botSessionIds } from "../notifications";
import { dsBotMeta } from "../meta";
import { DsBotRoot, dsBotStartup } from "./index";
import { DsBotIcon } from "./avatar";
import { dsBotSettings, teamMemorySettings } from "./settings";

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
  settingsContent: { memory: teamMemorySettings },
  notifications: botNotifications,
};

import type { AppPluginAdapter } from "../../../../client/inject/app-types";
import { botNotifications } from "../notifications";
import { dsBotMeta } from "../meta";
import { DsBotRoot, dsBotStartup } from "./index";
import { DsBotIcon } from "./avatar";
import { dsBotSettings } from "./management";

export const dsBotAppPlugin: AppPluginAdapter = {
  meta: dsBotMeta,
  renderIcon: DsBotIcon,
  mountPoints: ["app.mode", "app.settings"],
  mode: DsBotRoot,
  get modeStartup() {
    return dsBotStartup;
  },
  modeSidebarActions: "footer",
  settingsGroupTitle: { zh: "机器人", en: "Bots" },
  settings: dsBotSettings,
  notifications: botNotifications,
};

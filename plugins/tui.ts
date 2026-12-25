import type { DshStore } from "../shared/app-store";
import { sidechatTuiPlugin } from "./sidechat/tui";
import { isPluginInstalled, type TuiPluginAdapter } from "./types";

export const tuiPlugins: readonly TuiPluginAdapter[] = [sidechatTuiPlugin];

export function getActiveTuiPlugins(store: DshStore): TuiPluginAdapter[] {
  return tuiPlugins.filter(plugin => isPluginInstalled(store, plugin.meta.packageName));
}

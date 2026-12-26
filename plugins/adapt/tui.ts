import type { DshStore } from "../../client/shared/app-store";
import { sidechatTuiPlugin } from "./sidechat/tui";
import { supermeshTuiPlugin } from "./supermesh/tui";
import { thirdKernelTuiPlugin } from "./third-kernel/tui";
import { isPluginInstalled, type TuiPluginAdapter } from "./types";


export const tuiPlugins: readonly TuiPluginAdapter[] = [sidechatTuiPlugin, supermeshTuiPlugin, thirdKernelTuiPlugin];

export function getActiveTuiPlugins(store: DshStore): TuiPluginAdapter[] {
  return tuiPlugins.filter(plugin => isPluginInstalled(store, plugin.meta.packageName));
}

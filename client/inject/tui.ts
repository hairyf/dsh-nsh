import type { DshStore } from "../shared/app-store";
import { tuiPlugins } from "../../plugins/registry/tui";
import type { TuiPluginAdapter } from "./tui-types";
import { isAdapterActive } from "./activation";
import { dynamicTui } from "./dynamic";
export const registeredTuiPlugins = () => [...tuiPlugins, ...dynamicTui.entries()];
export function getActiveTuiPlugins(store: DshStore): TuiPluginAdapter[] {
  return registeredTuiPlugins().filter((plugin) => isAdapterActive(store, plugin.meta));
}

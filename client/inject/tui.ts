import type { DshStore } from "../shared/app-store";
import { tuiPlugins } from "../../plugins/registry/tui";
import type { TuiPluginAdapter } from "./tui-types";
import { isAdapterActive } from "./activation";
export function getActiveTuiPlugins(store: DshStore): TuiPluginAdapter[] {
  return tuiPlugins.filter((plugin) => isAdapterActive(store, plugin.meta));
}

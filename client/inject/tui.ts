import type { DshStore } from "../shared/app-store";
import type { TuiPluginAdapter } from "./tui-types";
import { isAdapterActive } from "./activation";
import { dynamicTui } from "./dynamic";
export function getActiveTuiPlugins(store: DshStore): TuiPluginAdapter[] {
  return dynamicTui.entries(store).filter((plugin) => isAdapterActive(store, plugin.meta));
}

export function tuiManagers(store: DshStore) {
  return getActiveTuiPlugins(store).flatMap((plugin) =>
    plugin.management ? [plugin.management] : [],
  );
}

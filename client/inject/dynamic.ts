import { signal } from "nsh";
import type { AppPluginAdapter } from "./app-types";
import type { TuiPluginAdapter } from "./tui-types";
import type { PluginCommand } from "./commands";
import type { ActionExtension } from "./actions";

function registry<T>() {
  const entries = signal<T[]>([]);
  return {
    entries,
    add(item: T) {
      entries.update((items) => [...items, item]);
      return () => entries.update((items) => items.filter((entry) => entry !== item));
    },
  };
}
export const dynamicApp = registry<AppPluginAdapter>();
export const dynamicTui = registry<TuiPluginAdapter>();
export const dynamicCommands = registry<PluginCommand>();
export const dynamicActions = registry<ActionExtension>();

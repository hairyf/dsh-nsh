import { signal, type Signal } from "nsh";
import type { ExtensionSetting } from "@dsh-nsh/extensions";
import type { createManagement } from "../shared/management";
import type { AppPluginAdapter } from "./app-types";
import type { TuiPluginAdapter } from "./tui-types";
import type { PluginCommand } from "./commands";
import type { ActionExtension } from "./actions";
import type { TerminalAction, TerminalOverlay } from "./terminal-actions";

type Host = { management: ReturnType<typeof createManagement> };
export function registry<T>() {
  type Entry = { item: T; order: number };
  const hosts = new WeakMap<object, Signal<Entry[]>>();
  function list(store: Host) {
    const key = store.management ?? store;
    let rows = hosts.get(key);
    if (!rows) hosts.set(key, (rows = signal<Entry[]>([])));
    return rows;
  }
  return {
    rows: (store: Host) => list(store)(),
    entries(store: Host) {
      return list(store)().map((entry) => entry.item);
    },
    add(item: T, store: Host, order = Infinity) {
      const entries = list(store);
      const row = { item, order };
      entries.update((items) => [...items, row].sort((a, b) => a.order - b.order));
      return () => entries.update((items) => items.filter((entry) => entry !== row));
    },
  };
}
export const dynamicApp = registry<AppPluginAdapter>();
export const dynamicTui = registry<TuiPluginAdapter>();
export const dynamicCommands = registry<PluginCommand>();
export const dynamicActions = registry<ActionExtension>();
export const dynamicSettings = registry<{ id: string; setting: ExtensionSetting }>();
export const terminalExtensions = registry<TerminalAction>();
export const terminalOverlays = registry<TerminalOverlay>();

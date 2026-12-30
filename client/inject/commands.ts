import type { connectBridge } from "../shared/bridge";
import type { PluginMeta } from "./types";
import { supportsPluginUI } from "./visibility";

import { dynamicCommands } from "./dynamic";
export type PluginCommand = {
  name: string;
  meta: PluginMeta;
  aliases?: string[];
  usage?: string;
} & ({ overlay?: undefined } | { overlay: `plugin:${string}`; start(): void });

export function createPluginCommands(
  bridge: ReturnType<typeof connectBridge>,
  chinese: () => boolean,
  enabled: (meta: PluginMeta) => boolean,
  commands: readonly PluginCommand[],
) {
  // A remote host may advertise the same command independently of the local adapter.
  const hidden = new Set(
    commands
      .filter((c) => !supportsPluginUI(c.meta))
      .flatMap((c) => [c.name, ...(c.aliases ?? [])]),
  );
  const commandVisible = (name: string) => !hidden.has(name.toLowerCase());
  return {
    commandVisible,
    commands: () =>
      [...commands, ...dynamicCommands.entries()]
        .filter((c) => commandVisible(c.name) && enabled(c.meta))
        .map((c) => ({
          name: c.name,
          aliases: c.aliases,
          usage: c.usage,
          group: c.overlay ? "model" : "plugin",
          source: "plugin" as const,
          description: c.meta.description[chinese() ? "zh" : "en"],
        })),
    dispatch(
      name: string,
      backend: string,
      open: (id: `plugin:${string}`) => boolean,
      needSession: (name: string) => boolean,
      route: ((cmd: string, arg: string) => void) | undefined,
      arg: string,
    ) {
      if (!commandVisible(name)) {
        bridge.showNotice("/" + name, chinese() ? "命令不可用" : "Command unavailable", "warning");
        return false;
      }
      const command = [...commands, ...dynamicCommands.entries()].find((c) => c.name === name);
      if (!command) return undefined;
      if (!enabled(command.meta)) {
        bridge.showNotice(
          "/" + name,
          (chinese() ? "请启用 " : "Enable ") + command.meta.packageName,
          "warning",
        );
        return false;
      }
      if (!command.overlay) {
        if (!route) return false;
        route(command.name, arg);
        return true;
      }
      if (backend !== "dsh") return needSession(name);
      command.start();
      return open(command.overlay);
    },
  };
}

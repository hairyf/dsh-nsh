import type { connectBridge } from "../shared/bridge";
import type { PluginMeta } from "./types";
import { platform } from "nsh";
import { desktopCommands } from "../registry/catalog";
import type { createManagement } from "../shared/management";

import { dynamicCommands } from "./dynamic";
export type PluginCommand = {
  name: string;
  meta: PluginMeta;
  aliases?: string[];
  usage?: string;
} & ({ overlay?: undefined; run?: (arg: string) => boolean } | { overlay: `plugin:${string}`; start(): void });

export function createPluginCommands(
  bridge: ReturnType<typeof connectBridge>,
  chinese: () => boolean,
  enabled: (meta: PluginMeta) => boolean,
  management: ReturnType<typeof createManagement>,
) {
  // A remote host may advertise the same command independently of the local adapter.
  const commandVisible = (name: string) =>
    platform.desktop || platform.idiom === "terminal" || !desktopCommands.has(name.toLowerCase());
  return {
    commandVisible,
    commands: () =>
      dynamicCommands
        .entries({ management })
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
      route: ((cmd: string, arg: string) => boolean | void) | undefined,
      arg: string,
    ) {
      if (!commandVisible(name)) {
        bridge.showNotice("/" + name, chinese() ? "命令不可用" : "Command unavailable", "warning");
        return false;
      }
      const command = dynamicCommands.entries({ management }).find((c) => c.name === name);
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
        if (command.run) return command.run(arg);
        if (!route) return false;
        return route(command.name, arg) !== false;
      }
      if (backend !== "dsh") return needSession(name);
      command.start();
      return open(command.overlay);
    },
  };
}

import { createPluginCommands } from "../../client/inject/commands";
import { isAdapterActive } from "../../client/inject/activation";
import type { PluginMeta } from "../../client/inject/types";
import type { connectBridge } from "../../client/shared/bridge";
import type { createManagement } from "../../client/shared/management";
import { sidechatCommand } from "../adapt/sidechat/meta";
import { supermeshMeta } from "../adapt/supermesh/meta";
import { createKernelRuntime } from "../adapt/kernel/runtime";

export function createExtensions(
  bridge: ReturnType<typeof connectBridge>,
  management: ReturnType<typeof createManagement>,
  connected: () => boolean,
  session: () => string | null,
  chinese: () => boolean,
  selected: (sessionId: string, provider: string, model: string) => void,
) {
  const enabled = (meta: PluginMeta) => connected() && isAdapterActive({ management }, meta);
  const { command, ...kernel } = createKernelRuntime(bridge, session, chinese, selected, enabled);
  const commands = createPluginCommands(bridge, chinese, enabled, [
    sidechatCommand,
    { name: supermeshMeta.id, meta: supermeshMeta },
    command,
  ]);
  return { ...commands, ...kernel };
}

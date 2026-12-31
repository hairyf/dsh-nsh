import { createPluginCommands } from "../inject/commands";
import { isAdapterActive } from "../inject/activation";
import type { PluginMeta } from "../inject/types";
import type { connectBridge } from "../shared/bridge";
import type { createManagement } from "../shared/management";
import { runtimes } from "./runtime.generated";

export function createExtensions(
  bridge: ReturnType<typeof connectBridge>,
  management: ReturnType<typeof createManagement>,
  connected: () => boolean,
  session: () => string | null,
  chinese: () => boolean,
  selected: (sessionId: string, provider: string, model: string) => void,
) {
  const enabled = (meta: PluginMeta) =>
    connected() &&
    isAdapterActive({ management }, meta) &&
    management.builtins?.control(meta.packageName)?.enabled() !== false;
  const states = runtimes.map((create) => create(bridge, session, chinese, selected, enabled));
  return {
    ...(Object.assign({}, ...states) as ReturnType<(typeof runtimes)[number]>),
    ...createPluginCommands(bridge, chinese, enabled, management),
    modelAvailable: (provider: string) => states.every((state) => state.modelAvailable(provider)),
    reset: () => states.forEach((state) => state.reset()),
  };
}

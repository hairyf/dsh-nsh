import { createPluginCommands } from "../inject/commands";
import { isAdapterActive } from "../inject/activation";
import type { PluginMeta } from "../inject/types";
import type { connectBridge } from "../shared/bridge";
import type { createManagement } from "../shared/management";
import { modelOwners } from "./catalog";
import { dynamicSettings } from "../inject/dynamic";
import { computed } from "nsh";

export function createExtensions(
  bridge: ReturnType<typeof connectBridge>,
  management: ReturnType<typeof createManagement>,
  connected: () => boolean,
  chinese: () => boolean,
) {
  const enabled = (meta: PluginMeta) =>
    connected() &&
    isAdapterActive({ management }, meta) &&
    management.builtins?.control(meta.packageName)?.enabled() !== false;
  return {
    settings: computed(() => dynamicSettings.entries({ management })),
    ...createPluginCommands(bridge, chinese, enabled, management),
    modelAvailable: (provider: string) =>
      modelOwners.every(
        (meta) =>
          !meta.modelProviderPrefixes?.some((prefix) => provider.startsWith(prefix)) ||
          enabled(meta),
      ),
  };
}

import type { createManagement } from "../shared/management";
export { isAdapterActive, isPluginInstalled } from "@dsh-nsh/extensions/activation";

export type PluginInventory = {
  management: Pick<ReturnType<typeof createManagement>, "bundles" | "plugins">;
};

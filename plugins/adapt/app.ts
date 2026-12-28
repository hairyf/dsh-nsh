import type { DshStore } from "../../client/shared/app-store";
import type { AppPage } from "../../client/app/types/navigation";
import { cuaAnimationsAppPlugin } from "./cua-animations/app";
import { forgeAppPlugin } from "./forge/app";
import { readAloudAdapter, voiceInputAdapter } from "./speech";
import { thirdKernelAppPlugin } from "./third-kernel/app";
import { botNotifications } from "./ds-bot/notifications";
import { dsBotMeta } from "./ds-bot/meta";
import { DsBotRoot, dsBotStartup } from "./ds-bot/app";
import { DsBotIcon } from "./ds-bot/app/avatar";
import { dsBotSettings } from "./ds-bot/app/management";
import { sidechatAppPlugin } from "./sidechat/app";
import { supportsPluginUI } from "./visibility";
import { supermeshAppPlugin } from "./supermesh/app";
import {
  isAdapterActive,
  type AppPluginAdapter,
  type LauncherPluginItem,
  type SidebarPluginItem,
} from "./types";

const adapters: readonly AppPluginAdapter[] = [
  sidechatAppPlugin, supermeshAppPlugin,
  { meta: dsBotMeta, renderIcon: DsBotIcon, mountPoints: ["app.mode", "app.settings"], mode: DsBotRoot, get modeStartup() { return dsBotStartup; }, modeSidebarActions: "footer", settings: dsBotSettings, notifications: botNotifications },
  thirdKernelAppPlugin, readAloudAdapter, voiceInputAdapter, cuaAnimationsAppPlugin, forgeAppPlugin,
];

// Market and installed lists may also contain host-supplied rows for hidden adapters.
const hiddenPackages = new Set(adapters.filter(p => !supportsPluginUI(p.meta)).map(p => p.meta.packageName));
export const isAppPackageVisible = (name: string) => !hiddenPackages.has(name);
export const appPlugins: readonly AppPluginAdapter[] = adapters.filter(p => isAppPackageVisible(p.meta.packageName));

export function getActiveAppPlugins(store: DshStore): AppPluginAdapter[] {
  return appPlugins.filter(({ meta }) => isAdapterActive(store, meta));
}

export function getLauncherPluginItems(
  store: DshStore,
  t: (zh: string, en: string) => string,
): LauncherPluginItem[] {
  return getActiveAppPlugins(store)
    .filter(plugin => plugin.mountPoints.includes("app.launcher") && plugin.launcherItem)
    .map(plugin => plugin.launcherItem!(t));
}

export function getSidebarPluginItems(
  store: DshStore,
  t: (zh: string, en: string) => string,
): SidebarPluginItem[] {
  return getActiveAppPlugins(store)
    .filter(plugin => plugin.mountPoints.includes("app.sidebar") && plugin.sidebarItem && plugin.sidebarPage?.visible?.(store) !== false)
    .map(plugin => plugin.sidebarItem!(t))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

export function findSidebarPlugin(store: DshStore, page: AppPage): AppPluginAdapter | undefined {
  return getActiveAppPlugins(store).find(
    plugin => plugin.mountPoints.includes("app.sidebar") && plugin.sidebarPage?.page === page && plugin.sidebarPage.visible?.(store) !== false,
  );
}

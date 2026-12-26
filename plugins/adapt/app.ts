import type { DshStore } from "../../client/shared/app-store";
import type { AppPage } from "../../client/app/types/navigation";
import { readAloudAdapter, voiceInputAdapter } from "./speech";
import { thirdKernelAppPlugin } from "./third-kernel/app";
import { botNotifications } from "./ds-bot/notifications";
import { dsBotMeta } from "./ds-bot/meta";
import { DsBotRoot } from "./ds-bot/app";
import { DsBotIcon } from "./ds-bot/app/avatar";
import { dsBotSettings } from "./ds-bot/app/management";
import { sidechatAppPlugin } from "./sidechat/app";
import { supermeshAppPlugin } from "./supermesh/app";
import {
  isPluginInstalled,
  type AppPluginAdapter,
  type LauncherPluginItem,
  type SidebarPluginItem,
} from "./types";

export const appPlugins: readonly AppPluginAdapter[] = [
  sidechatAppPlugin, supermeshAppPlugin,
  { meta: dsBotMeta, renderIcon: DsBotIcon, mountPoints: ["app.mode", "app.settings"], mode: DsBotRoot, settings: dsBotSettings, notifications: botNotifications },
  thirdKernelAppPlugin, readAloudAdapter, voiceInputAdapter,
];

export function getActiveAppPlugins(store: DshStore): AppPluginAdapter[] {
  return appPlugins.filter(plugin => isPluginInstalled(store, plugin.meta.packageName, plugin.meta.hostRowId));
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
    .filter(plugin => plugin.mountPoints.includes("app.sidebar") && plugin.sidebarItem)
    .map(plugin => plugin.sidebarItem!(t))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

export function findSidebarPlugin(store: DshStore, page: AppPage): AppPluginAdapter | undefined {
  return getActiveAppPlugins(store).find(
    plugin => plugin.mountPoints.includes("app.sidebar") && plugin.sidebarPage?.page === page,
  );
}

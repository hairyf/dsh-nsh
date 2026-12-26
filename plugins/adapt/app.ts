import type { DshStore } from "../../client/shared/app-store";
import type { WorkspaceTab } from "../../client/app/shell/detail-layout";
import type { AppPage } from "../../client/app/types/navigation";
import { sidechatAppPlugin } from "./sidechat/app";
import { supermeshAppPlugin } from "./supermesh/app";
import {
  isPluginInstalled,
  type AppPluginAdapter,
  type LauncherPluginItem,
  type SidebarPluginItem,
} from "./types";

export const appPlugins: readonly AppPluginAdapter[] = [sidechatAppPlugin, supermeshAppPlugin];

export function getActiveAppPlugins(store: DshStore): AppPluginAdapter[] {
  return appPlugins.filter(plugin => isPluginInstalled(store, plugin.meta.packageName));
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

export function findWorkspacePlugin(tab: WorkspaceTab): AppPluginAdapter | undefined {
  return appPlugins.find(
    plugin => plugin.mountPoints.includes("app.workspace.tab") && plugin.workspaceTab?.tab === tab,
  );
}

export function findSidebarPlugin(page: AppPage): AppPluginAdapter | undefined {
  return appPlugins.find(
    plugin => plugin.mountPoints.includes("app.sidebar") && plugin.sidebarPage?.page === page,
  );
}

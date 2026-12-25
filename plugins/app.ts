import type { DshStore } from "../shared/app-store";
import type { WorkspaceTab } from "../apps/app/layout/detail-layout";
import { sidechatAppPlugin } from "./sidechat/app";
import { isPluginInstalled, type AppPluginAdapter, type LauncherPluginItem } from "./types";

export const appPlugins: readonly AppPluginAdapter[] = [sidechatAppPlugin];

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

export function findWorkspacePlugin(tab: WorkspaceTab): AppPluginAdapter | undefined {
  return appPlugins.find(
    plugin => plugin.mountPoints.includes("app.workspace.tab") && plugin.workspaceTab?.tab === tab,
  );
}

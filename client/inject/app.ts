import type { DshStore } from "../shared/app-store";
import type { AppPage } from "../app/types/navigation";
import { adapters } from "../../plugins/registry/app";
import { supportsPluginUI } from "./visibility";
import { isAdapterActive } from "./activation";
import type {
  AppPluginAdapter,
  LauncherExtension,
  LauncherExtensionContext,
  LauncherPluginItem,
  SidebarPluginItem,
} from "./app-types";

// Market and installed lists may also contain host-supplied rows for hidden adapters.
const hiddenPackages = new Set(
  adapters.filter((p) => !supportsPluginUI(p.meta)).map((p) => p.meta.packageName),
);
export const isAppPackageVisible = (name: string) => !hiddenPackages.has(name);
export const appPlugins: readonly AppPluginAdapter[] = adapters.filter((p) =>
  isAppPackageVisible(p.meta.packageName),
);

export function getActiveAppPlugins(
  store: DshStore,
  point?: AppPluginAdapter["mountPoints"][number],
): AppPluginAdapter[] {
  return appPlugins.filter(
    ({ meta, mountPoints }) =>
      (!point || mountPoints.includes(point)) && isAdapterActive(store, meta),
  );
}

export function registeredModes() {
  return appPlugins.filter((plugin) => plugin.mode && plugin.mountPoints.includes("app.mode"));
}

export function getLauncherPluginItems(
  store: DshStore,
  t: (zh: string, en: string) => string,
): LauncherPluginItem[] {
  return getActiveAppPlugins(store, "app.launcher")
    .filter((plugin) => plugin.launcherItem)
    .map((plugin) => plugin.launcherItem!(t));
}

export function getLauncherExtensions(ctx: LauncherExtensionContext): LauncherExtension {
  const items: LauncherPluginItem[] = [];
  let placeholder: string | undefined;
  let emptyError: string | undefined;
  let suppressNavigate = false;
  for (const plugin of getActiveAppPlugins(ctx.store, "app.launcher")) {
    if (plugin.launcherItem) items.push(plugin.launcherItem(ctx.t));
    const ext = plugin.launcherExtension?.(ctx);
    if (!ext) continue;
    if (ext.placeholder && !placeholder) placeholder = ext.placeholder;
    if (ext.emptyError && !emptyError) emptyError = ext.emptyError;
    if (ext.suppressNavigate) suppressNavigate = true;
    items.push(...ext.items);
  }
  return { placeholder, emptyError, suppressNavigate, items };
}

export function getSidebarPluginItems(
  store: DshStore,
  t: (zh: string, en: string) => string,
): SidebarPluginItem[] {
  return getActiveAppPlugins(store, "app.sidebar")
    .filter((plugin) => plugin.sidebarItem && plugin.sidebarPage?.visible?.(store) !== false)
    .map((plugin) => plugin.sidebarItem!(t))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

export function findSidebarPlugin(store: DshStore, page: AppPage): AppPluginAdapter | undefined {
  return getActiveAppPlugins(store, "app.sidebar").find(
    (plugin) => plugin.sidebarPage?.page === page && plugin.sidebarPage.visible?.(store) !== false,
  );
}

export function getWorkspaceProvider(store: DshStore): AppPluginAdapter | undefined {
  return getActiveAppPlugins(store, "app.workspace.provider").find(
    (plugin) => plugin.workspaceProvider,
  );
}

export function formatWorkspaceSessionNotice(
  store: DshStore,
  detail: string | undefined,
  zh: boolean,
): string | undefined {
  for (const plugin of getActiveAppPlugins(store, "app.workspace.provider")) {
    const formatted = plugin.workspaceProvider?.sessionNotice?.(detail, zh);
    if (formatted !== undefined && formatted !== detail) return formatted;
  }
  return detail;
}

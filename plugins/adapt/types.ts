import type { JSX } from "nsh";
import type { IconName } from "../../client/components/gallery-ui";
import type { DshStore } from "../../client/shared/app-store";
import type { WorkspaceTab } from "../../client/app/shell/detail-layout";
import type { Navigation } from "../../client/app/types/navigation";
import type { DetailData } from "../../client/app/features/workspace/parts";
import type { Surface } from "../../client/tui/side-panel/surface";

export type PluginMountPoint = "app.launcher" | "app.workspace.tab" | "app.sidebar" | "tui.side-panel";

export interface PluginMeta {
  id: string;
  packageName: string;
  installSpec?: string;
  title: { zh: string; en: string };
  description: { zh: string; en: string };
  icon: IconName;
}

export interface LauncherPluginItem {
  id: string;
  tab: WorkspaceTab;
  icon: IconName;
  label: string;
}

export interface SidebarPluginItem {
  id: string;
  page: `plugin:${string}`;
  icon: IconName;
  label: string;
  order?: number;
}

export interface SidebarPluginPageProps {
  store: DshStore;
  compact: boolean;
  navigate: Navigation;
  openSession?: (id: string) => void;
}

export interface WorkspaceTabRenderProps {
  initialQuestion?: string;
  model: DetailData;
  title: (value: string) => void;
  revealMain: () => void;
}

export interface AppPluginAdapter {
  meta: PluginMeta;
  mountPoints: readonly PluginMountPoint[];
  launcherItem?: (t: (zh: string, en: string) => string) => LauncherPluginItem;
  sidebarItem?: (t: (zh: string, en: string) => string) => SidebarPluginItem;
  sidebarPage?: {
    page: `plugin:${string}`;
    render: (props: SidebarPluginPageProps) => JSX.Element;
  };
  workspaceTab?: {
    tab: WorkspaceTab;
    render: (props: WorkspaceTabRenderProps) => JSX.Element;
  };
}

export interface TuiPluginAdapter {
  meta: PluginMeta;
  mountPoints: readonly PluginMountPoint[];
  tuiPanel?: {
    id: string;
    render: (ctx: Surface) => JSX.Element;
  };
}

const INACTIVE_PHASES = new Set(["failed", "disposed", "inactive"]);

export function isPluginInstalled(store: DshStore, packageName: string): boolean {
  const plugins = store.management.plugins();
  if (plugins.some(p => p.moduleName === packageName && p.enabled && !INACTIVE_PHASES.has(p.fiberPhase ?? ""))) {
    return true;
  }
  const bundles = store.management.bundles();
  return bundles.some(b => b.name === packageName && b.installed && b.enabled);
}

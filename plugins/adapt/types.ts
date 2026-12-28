import type { JSX } from "nsh";
import type { IconName } from "../../client/components/gallery-ui";
import type { DshStore } from "../../client/shared/app-store";
import type { SessionSummary } from "../../client/shared/domain-types";
import type { WorkspaceTab } from "../../client/app/shell/detail-layout";
import type { Navigation } from "../../client/app/types/navigation";

export type PluginMountPoint = "app.palette" | "app.session.leading" | "app.session.header" | "app.session.hover" | "app.composer.end" | "app.composer.dock" | "app.mode" | "app.settings" | "app.configuration" | "app.launcher" | "app.workspace.tab" | "app.sidebar" | "app.preview.overlay" | "tui.side-panel";

export interface SessionHoverItem {
  icon: IconName;
  label: string;
  note: string;
}

export interface PluginMeta {
  id: string;
  packageName: string;
  installSpec?: string;
  hostRowId?: string;
  requiredRows?: readonly string[];
  componentRows?: readonly string[];
  enabledSetting?: { ns: string; key: string };
  /** A module supplied and managed by this bundle, with no independent install. */
  embeddedIn?: string;
  /** Only expose the graphical UI on desktop; services and TUI are independent. */
  desktopOnly?: boolean;
  /** Exact host titles of durable workspaces initially pinned in the classic sidebar. */
  defaultPinnedWorkspaces?: readonly string[];
  /** A durable workspace managed by the adapter, also covered by Hide default workspace. */
  defaultWorkspaceSuffix?: string;
  title: { zh: string; en: string };
  description: { zh: string; en: string };
  icon: IconName;
  cardIconSize?: number;
}

export interface LauncherPluginItem {
  id: string;
  tab: WorkspaceTab;
  icon: IconName;
  label: string;
}

type PluginIcon = (props:{size:number;tint:string})=>JSX.Element;
export interface SidebarPluginItem {
  renderIcon?: PluginIcon;
  trailing?: (props: { store: DshStore; rail: boolean }) => JSX.Element;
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
  openConfiguration?: () => void;
}


export interface PluginSettingsPageProps {
  store: DshStore;
  compact: boolean;
  back: () => void;
  /** Local id within this adapter's settings group. */
  select: (id: string) => void;
}

export interface PluginSettingsSection {
  id: string;
  icon: IconName;
  title: string;
  detail: string;
  keywords: string;
  render: (props: PluginSettingsPageProps) => JSX.Element;
}

export interface ComposerEndProps {
  store:DshStore;
  Trigger:(props:{testID:string;label:string;accessibilityLabel?:string;onPress:()=>void})=>JSX.Element;
}
// Business components stay mounted independently of the host's page selection.
// Layout policy is reactive: a details pane may temporarily force a rail.
export interface ModeLayout {
  rail: () => boolean;
  width: () => number;
  minWidth: number;
  maxWidth: number;
  minContentWidth: number;
  resize: (width: number) => void;
  fold: () => void;
  search: () => void;
  drawerOpen: () => boolean;
  setDrawer: (open: boolean) => void;
  drawerOnRail?: () => boolean;
  insetContent?: boolean;
}

export interface ModeFrameProps {
  layout: ModeLayout;
  SidebarBody: () => JSX.Element;
  Content: () => JSX.Element;
  Overlays?: () => JSX.Element;
  ids?: { root: string; sidebar: string; drawer: string };
}

export interface ModeProps {
  store: DshStore;
  compact: boolean;
  scope: string;
  switchMode: () => void;
  // Only the user's desktop preference is shared, never a drawer or a forced rail.
  desktopSidebar: { folded: () => boolean; setFolded: (folded: boolean) => void };
  openSettings?: () => void;
  settingsOpen?: () => boolean;
  /** The mode stays mounted under a host flow, but must not claim input or present overlays. */
  suspended?: () => boolean;
  Frame: (props: ModeFrameProps) => JSX.Element;
  sidebarContent?: { active: () => boolean; close: () => void };
  notificationPath?: () => string[] | undefined;
  consumeNotification?: () => void;
}

export interface ModeNotifications {
  accepts(path: string[]): boolean;
  subscribe(store: DshStore, owner: string, publish: import("../../client/app/utils/session-notifications").PublishNotification): void;
}

export interface AppPluginAdapter {
  previewOverlay?: {
    key: string;
    visible?: (store: DshStore) => boolean;
    render: (props: { data: unknown; width: number; height: number; frameRate: number }) => JSX.Element;
  };
  notifications?: ModeNotifications;
  renderIcon?: PluginIcon;
  workspaceSlot?: import('./workspace').WorkspaceSlot;
  meta: PluginMeta;
  mountPoints: readonly PluginMountPoint[];
  palette?: {
    kind: string;
    loading: (s:DshStore)=>string;
    rows: (s:DshStore,close:()=>void)=>Array<{
      id:string;label:string;keywords?:string[];note?:string;description?:string;checked?:boolean;disabled?:boolean;
      icon?:()=>JSX.Element;run:()=>void;
    }>;
  };
  sessionBadge?: (props: {
    store: DshStore;
    sessionId: string;
    header: boolean;
    /** Live list snapshot, available without opening the session. */
    session?: () => SessionSummary;
  }) => JSX.Element;
  /** Read the listed summary only. Hovering must never open a session. */
  sessionHover?: (store: DshStore, session: SessionSummary) => SessionHoverItem | null;
  composerEnd?: (props: ComposerEndProps) => JSX.Element;
  composerDock?: (props: { store: DshStore }) => JSX.Element;
  mode?: (props: ModeProps) => JSX.Element;
  /** Presentation only, before the host has verified any plugin capabilities. */
  modeStartup?: {
    sidebarId: string;
    width: number;
    SidebarBody: (props: { rail: boolean; compact: boolean; zh: boolean }) => JSX.Element;
  };
  modeSidebarActions?: "header" | "footer";
  settings?: (t: (zh: string, en: string) => string) => readonly PluginSettingsSection[];
  configuration?: {
    visible?: (store: DshStore) => boolean;
    configured?: (store: DshStore) => boolean | undefined;
    render: (props: { store: DshStore; compact: boolean; back: () => void; components?: JSX.Element }) => JSX.Element;
  };
  launcherItem?: (t: (zh: string, en: string) => string) => LauncherPluginItem;
  sidebarItem?: (t: (zh: string, en: string) => string) => SidebarPluginItem;
  sidebarPage?: {
    visible?: (store: DshStore) => boolean;
    page: `plugin:${string}`;
    render: (props: SidebarPluginPageProps) => JSX.Element;
  };

}

export interface TuiOverlayChoice {
  label: string;
  confirm?: boolean;
  run?: () => void;
  secret?: { valid: () => boolean; submit: (value: string) => void };
}

export interface TuiPluginAdapter {
  panelSlot?: import('./panels').PanelSlot;
  overlay?: { id: string; drafts?: boolean; choices: (store:DshStore, close:()=>void)=>TuiOverlayChoice[] };
  meta: PluginMeta;
  mountPoints: readonly PluginMountPoint[];
}

export function pluginActivationIssue(store: Pick<DshStore, "management">, meta: PluginMeta, zh: boolean, steps = false) {
  const t = (cn: string, en: string) => zh ? cn : en;
  const bundle = store.management.bundles().find(b => b.name === meta.packageName);
  const host = bundle?.rows.find(row => row.rowId === meta.hostRowId);
  const entry = host?.entryId ? store.management.plugins().find(row => row.entryId === host.entryId) : undefined;
  if (steps) {
    if (!host || !entry || bundle?.error) return t("在插件管理中检查安装，重启 DSH 后重新检查", "Check installation in Plugins, restart DSH and check again");
    if (!entry.enabled) return t("在插件管理中启用主插件，再重新检查", "Enable the main plugin in Plugins, then check again");
    if (entry.fiberPhase === "failed") return t("安装与 DSH 兼容的插件及依赖，重启 DSH 后重新检查", "Install compatible plugin dependencies, restart DSH and check again");
    return t("等待主插件启动后重新检查", "Check again after startup");
  }
  if (bundle?.availability === "missing") return t("未找到插件包", "Package missing");
  if (bundle?.error) return t("插件包错误：", "Bundle error: ") + bundle.error.code;
  if (!host) return t("缺少主插件声明", "Main plugin not declared");
  if (!entry) return t("主插件未挂载", "Main plugin not mounted");
  if (!entry.enabled) return t("主插件已停用", "Main plugin disabled");
  if (entry.fiberPhase === "failed") {
    const diagnostic = "diagnostic" in entry && typeof entry.diagnostic === "string" ? entry.diagnostic : "";
    // Never echo unfiltered Host diagnostics (paths, stack traces, credentials) into the menu.
    const missing = /The requested module '(@?[\w./-]+)' does not provide an export named '(\w+)'/.exec(diagnostic);
    if (missing) return t(`${missing[1].split('/').pop()} 缺少 ${missing[2]}`, `${missing[1].split('/').pop()} lacks ${missing[2]}`);
    return t("主插件加载失败", "Main plugin failed to load");
  }
  if (entry.fiberPhase === "loading" || entry.fiberPhase === "pending") return t("正在启动主插件", "Main plugin starting");
  return t("主插件未运行", "Main plugin not running");
}

const INACTIVE_PHASES = new Set(["failed", "disposed", "inactive"]);

export function isPluginInstalled(store: Pick<DshStore, "management">, packageName: string, hostRowId?: string, embeddedIn?: string): boolean {
  const bundles = store.management.bundles();
  const parent = embeddedIn ? bundles.find(b => b.name === embeddedIn) : undefined;
  const bundle = bundles.find(b => b.name === packageName) ?? parent;
  if (bundle && (!bundle.enabled || bundle.error || bundle.availability === "missing")) return false;
  // Older profiles may leave an entry in the last list after removing its dependency.
  if (bundle && !bundle.installed && !bundle.availability && !bundle.official && !bundle.rows?.length) return false;
  const entries = store.management.plugins();
  if (hostRowId) {
    // installed denotes a profile dependency, not whether the installation supplies a live host.
    const host = bundle?.rows?.find(row => row.rowId === hostRowId && (!embeddedIn || row.moduleName === packageName));
    if (bundle && !host?.entryId) return false;
    return entries.some(row =>
      (host ? row.entryId === host.entryId : row.moduleName === packageName) &&
      (!embeddedIn || row.moduleName === packageName) &&
      row.enabled && row.fiberPhase === "active");
  }
  const rows = entries.filter(p => p.moduleName === packageName &&
    (!bundle?.rows?.length || bundle.rows.some(r => r.entryId === p.entryId)));
  if (!rows.length && bundle?.rows?.length) {
    return bundle.rows.some(r => entries.some(p => p.entryId === r.entryId && p.enabled && p.fiberPhase === "active"));
  }
  return rows.length ? rows.some(p => p.enabled && !INACTIVE_PHASES.has(p.fiberPhase ?? "")) : !!bundle;
}

export function isAdapterActive(store: Pick<DshStore, "management">, meta: PluginMeta) {
  if (!isPluginInstalled(store, meta.packageName, meta.hostRowId, meta.embeddedIn)) return false;
  if (!meta.requiredRows) return true;
  const bundle = store.management.bundles().find(b => b.name === meta.packageName);
  return !bundle?.rows?.length || meta.requiredRows.every(id => isPluginInstalled(store, meta.packageName, id));
}

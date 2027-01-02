import type { JSX } from "nsh";
import type { IconName } from "../components/gallery-ui";
import type { DshStore } from "../shared/app-store";
import type { Bundle } from "../shared/contracts/management";
import type { SessionSummary } from "../shared/domain-types";
import type { WorkspaceTab } from "../app/shell/detail-layout";
import type { AppPage, Navigation } from "../app/types/navigation";

import type { PluginMeta } from "./types";
type PluginMountPoint =
  | "app.palette"
  | "app.session.leading"
  | "app.session.header"
  | "app.session.hover"
  | "app.composer.end"
  | "app.composer.dock"
  | "app.composer.status"
  | "app.mode"
  | "app.settings"
  | "app.configuration"
  | "app.launcher"
  | "app.library"
  | "app.workspace.tab"
  | "app.workspace.provider"
  | "app.sidebar"
  | "app.preview.overlay";

export interface SessionHoverItem {
  icon: IconName;
  label: string;
  note: string;
}

export interface LauncherPluginItem {
  id: string;
  tab: WorkspaceTab;
  icon: IconName;
  label: string;
}

type PluginIcon = (props: { size: number; tint: string }) => JSX.Element;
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

export type SettingsDestination =
  | "providers"
  | `provider:${string}`
  | `plugin:${string}:${string}`
  | `configuration:${string}`;

export interface PluginSettingsPageProps {
  store: DshStore;
  compact: boolean;
  back: () => void;
  /** Local id within this adapter's settings group. */
  select: (id: string) => void;
  openSettings?: (destination: SettingsDestination) => void;
  navigate?: Navigation;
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
  store: DshStore;
  Trigger: (props: {
    testID: string;
    label: string;
    accessibilityLabel?: string;
    onPress: () => void;
  }) => JSX.Element;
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
  /** The content supplies a draggable title row when the shell controls overlay it. */
  sharedTitle?: boolean;
  TitleActions?: () => JSX.Element;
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
  // Each mode remembers its own desktop width and visibility. Drawers are transient.
  desktopSidebar: {
    folded: () => boolean;
    setFolded: (folded: boolean) => void;
    width: () => number;
    resize: (width: number) => void;
  };
  openSettings?: (destination?: SettingsDestination) => void;
  settingsOpen?: () => boolean;
  /** The mode stays mounted under a host flow, but must not claim input or present overlays. */
  suspended?: () => boolean;
  Frame: (props: ModeFrameProps) => JSX.Element;
  sidebarContent?: {
    active: (page?: AppPage) => boolean;
    openPlugins: () => void;
    back: () => void;
    close: () => void;
  };
  notificationPath?: () => string[] | undefined;
  consumeNotification?: () => void;
}

export interface ModeNotifications {
  accepts(path: string[]): boolean;
  subscribe(
    store: DshStore,
    owner: string,
    publish: import("../app/utils/session-notifications").PublishNotification,
    activity?: (notice: import("../app/utils/notify/activity").Activity | null) => void,
    foreground?: () => boolean,
  ): void;
}

export interface LibrarySectionProps {
  store: DshStore;
  single: boolean;
  narrow: boolean;
  actions?: JSX.Element;
  install?: (item: Bundle) => void;
}

export interface LibraryItemProps {
  store: DshStore;
  itemKey: string;
}

export interface WorkspaceCreatorActions {
  close: () => void;
}

export interface WorkspaceCreatorSource {
  id: string;
  label: string;
  Creator: (props: WorkspaceCreatorActions) => JSX.Element;
  busy: () => boolean;
}

export interface WorkspaceProviderController {
  localSources?: WorkspaceCreatorSource[];
  Creator?: WorkspaceCreatorSource["Creator"];
  isProject(): boolean;
  connected(): boolean;
  busy(): boolean;
  reveal(): void;
  reconnect(path?: string): Promise<void>;
  disconnect(remote: unknown): Promise<void>;
  initInstructions(content: string): Promise<void>;
  dispose(): void;
  Controls: () => JSX.Element;
}

export interface WorkspaceProvider {
  OverviewSection?: (props: { store: DshStore }) => JSX.Element;
  create(store: DshStore, onNavigate: () => void, openCreator: () => void): WorkspaceProviderController;
  sessionNotice?: (detail: string | undefined, zh: boolean) => string | undefined;
}

export interface ComposerStatus {
  icon: IconName;
  label: string;
  value?: string;
  onPress(): void;
}

export interface AppPluginAdapter {
  library?: {
    page: string;
    /** Expose a library tab with a matching plugins.library.page slot. */
    tab?: { command?: string };
    section: (props: LibrarySectionProps) => JSX.Element;
    itemExtras?: (props: LibraryItemProps) => JSX.Element;
  };
  previewOverlay?: {
    key: string;
    visible?: (store: DshStore) => boolean;
    render: (props: {
      data: unknown;
      width: number;
      height: number;
      frameRate: number;
    }) => JSX.Element;
  };
  notifications?: ModeNotifications;
  notificationOptions?: readonly import("../shared/notification-settings").NotificationOption[];
  notificationFilter?: (store: DshStore) => (session: SessionSummary) => boolean;
  renderIcon?: PluginIcon;
  workspaceSlot?: import("./workspace").WorkspaceSlot;
  workspaceProvider?: WorkspaceProvider;
  meta: PluginMeta;
  mountPoints: readonly PluginMountPoint[];
  palette?: {
    kind: string;
    modelProviders?: Record<string, {
      name: string;
      icon: (size: number) => JSX.Element;
      replacesDefaultOf?: string;
    }>;
    loading: (s: DshStore) => string;
    rows: (
      s: DshStore,
      close: () => void,
    ) => Array<{
      id: string;
      label: string;
      keywords?: string[];
      note?: string;
      description?: string;
      checked?: boolean;
      disabled?: boolean;
      icon?: () => JSX.Element;
      run: () => void;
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
  composerStatus?: (store: DshStore, openPanel: (id: string) => void) => ComposerStatus | null;
  composerDock?: (props: { store: DshStore }) => JSX.Element;
  mode?: (props: ModeProps) => JSX.Element;
  /** Host sessions owned by the mode even when it uses a shared project folder. */
  modeSessionIds?: (store: DshStore) => ReadonlySet<string> | undefined;
  /** Presentation only, before the host has verified any plugin capabilities. */
  modeStartup?: {
    sidebarId: string;
    width?: number;
    SidebarBody: (props: { rail: boolean; compact: boolean; zh: boolean }) => JSX.Element;
  };
  modeSidebarActions?: "header" | "footer";
  desktopModeSwitch?: "sidebar" | "titleBar";
  settingsGroupTitle?: PluginMeta["title"];
  settings?: (t: (zh: string, en: string) => string) => readonly PluginSettingsSection[];
  configuration?: {
    visible?: (store: DshStore) => boolean;
    configured?: (store: DshStore) => boolean | undefined;
    render: (props: {
      store: DshStore;
      compact: boolean;
      back: () => void;
      inline?: boolean;
      components?: JSX.Element;
    }) => JSX.Element;
  };
  launcherItem?: (t: (zh: string, en: string) => string) => LauncherPluginItem;
  sidebarItem?: (t: (zh: string, en: string) => string) => SidebarPluginItem;
  sidebarPage?: {
    visible?: (store: DshStore) => boolean;
    page: `plugin:${string}`;
    render: (props: SidebarPluginPageProps) => JSX.Element;
  };
}

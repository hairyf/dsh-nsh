export type AlertKind = "done" | "failed" | "stopped" | "approval" | "question";
import type { JSX, TextStyle, ViewStyle } from "nsh";
import type {
  Data,
  DshStore,
  Bundle,
  SessionSummary,
  TranscriptItem,
  QueuedMessage,
} from "./index";
export type SlotName =
  | "app-cast.overlay"
  | "connectors.custom"
  | "contextMenu.content"
  | "contextMenu.icon"
  | "conversation.approval.detail"
  | "conversation.chat.aside"
  | "conversation.chat.assistant-actions"
  | "conversation.chat.commandview"
  | "conversation.chat.flow"
  | "conversation.chat.markdown.fence"
  | "conversation.chat.message.images"
  | "conversation.chat.node"
  | "conversation.chat.reasoning.body"
  | "conversation.chat.selection-actions"
  | "conversation.chat.text-interaction"
  | "conversation.chat.turnTail"
  | "conversation.chat.user-actions"
  | "conversation.chat.user.before"
  | "conversation.chat.user.images"
  | "conversation.composer"
  | "conversation.composer.bar"
  | "conversation.composer.dock"
  | "conversation.header"
  | "conversation.header.leading"
  | "conversation.hero.agentPreset"
  | "conversation.hero.brand.mark"
  | "conversation.hero.frame"
  | "conversation.hero.headline"
  | "conversation.hero.options"
  | "conversation.hero.workspace"
  | "conversation.hero.workspace.directoryFlow"
  | "conversation.hero.workspace.mark"
  | "conversation.input.activity"
  | "conversation.input.attachments"
  | "conversation.session.panel.progress"
  | "conversation.input.dock"
  | "conversation.input.left"
  | "conversation.input.model"
  | "conversation.input.model.label"
  | "conversation.input.model.options"
  | "conversation.input.model.pane"
  | "conversation.input.model.teamIcon"
  | "conversation.input.overlay"
  | "conversation.input.permission"
  | "conversation.input.placeholder"
  | "conversation.input.plan"
  | "conversation.input.reference.icon"
  | "conversation.input.right"
  | "conversation.plan-review.actions"
  | "conversation.session"
  | "conversation.session.header"
  | "conversation.session.header.actions"
  | "conversation.session.header.corner"
  | "conversation.session.header.lineage"
  | "conversation.session.header.utilities"
  | "conversation.session.header.views.actions"
  | "conversation.session.panel.activity.icon"
  | "conversation.session.panel.activity.item.actions"
  | "conversation.session.panel.activity.item.content"
  | "conversation.session.panel.activity.item.details"
  | "conversation.session.panel.activity.item.status"
  | "conversation.session.panel.environment.row"
  | "conversation.session.panel.section"
  | "conversation.session.panel.section.actions"
  | "conversation.trajectory.images"
  | "conversation.user.text.node"
  | "conversation.view"
  | "deliverables.file.actions"
  | "deliverables.review.file.actions"
  | "devtools.bottom.tab"
  | "forge.change-request.card.actions"
  | "forge.changes.file.menu"
  | "forge.changes.toolbar"
  | "forge.diff.comment.actions"
  | "forge.diff.line.annotation"
  | "forge.review.conversation"
  | "main"
  | "main.conversation"
  | "plugins.add.actions"
  | "plugins.bundle.activation"
  | "plugins.bundle.config"
  | "plugins.bundle.settings"
  | "plugins.detail.actions"
  | "plugins.detail.badge"
  | "plugins.detail.section"
  | "plugins.item"
  | "plugins.item.control"
  | "plugins.item.preview"
  | "plugins.row.config"
  | "plugins.library.page"
  | "plugins.section.detail"
  | "plugins.tab"
  | "rightbar"
  | "rightbar.session"
  | "settings.action"
  | "settings.close"
  | "settings.general.group"
  | "settings.general.group.data.item"
  | "settings.general.group.display.item"
  | "settings.general.group.interaction.item"
  | "settings.general.group.notifications.item"
  | "settings.general.group.updates.item"
  | "settings.general.item"
  | "settings.header"
  | "settings.launcher"
  | "settings.launcher.notifications"
  | "settings.models.footer"
  | "settings.models.provider-card"
  | "settings.models.provider-detail"
  | "settings.models.sign-in"
  | "settings.notice"
  | "settings.onboarding"
  | "settings.remoteConnection.content"
  | "settings.remoteConnection.extensions"
  | "settings.section"
  | "settings.section.icon"
  | "settings.trigger"
  | "shell.bottom"
  | "shell.leading"
  | "shell.overlay"
  | "shell.quota-notice"
  | "sidebar"
  | "sidebar.brand.mark"
  | "sidebar.brand.name"
  | "sidebar.chat.conversation"
  | "sidebar.footer.action"
  | "sidebar.panellist"
  | "sidebar.panellist.actions"
  | "sidebar.panellist.trailing"
  | "sidebar.right.pane.tab"
  | "sidebar.right.pane.tab.title"
  | "sidebar.right.tab.document"
  | "sidebar.right.tab.document.action"
  | "sidebar.right.tab.document.actions"
  | "sidebar.right.tab.document.office.native"
  | "sidebar.right.tab.document.office.native.action"
  | "sidebar.right.tab.document.office.pdf"
  | "sidebar.right.tab.document.office.pdf.action"
  | "sidebar.right.tab.document.office.spreadsheet"
  | "sidebar.right.tab.document.unpreviewable"
  | "sidebar.right.tab.files.actions"
  | "sidebar.right.tab.guide"
  | "sidebar.right.tab.guide.actions"
  | "sidebar.right.tab.guide.entry"
  | "sidebar.right.tab.menu.item"
  | "sidebar.session.action"
  | "sidebar.session.row.hover"
  | "sidebar.session.row.leading"
  | "sidebar.session.row.trailing"
  | "sidebar.settings"
  | "sidebar.toggle.badge"
  | "sidebar.workspaces"
  | "sidebar.workspaces.directoryFlow"
  | "sidebar.workspaces.header.action"
  | "sidebar.workspaces.session.menu.item"
  | "sidebar.workspaces.session.row.action"
  | "tool.call.images"
  | "tool.call.toolview"
  | "tool.view.cordis"
  | "workspace.dialogs.directoryFlow"
  | "workspace.picker.directoryFlow"
  | "workspace.toast";
export interface NotificationOption {
  id: string;
  title: [string, string];
  detail: [string, string];
  defaultValue?: boolean;
}

export interface Activity {
  template: string;
  target: NotificationTarget;
  kind: "running" | "waiting" | "done" | "failed";
  title: string;
  text: string;
  publicText: string;
  chip?: string;
  focusChip?: string;
  badgeCount?: number;
  sinceMs?: number;
  requestId?: string;
  eventId?: string;
}

export type IconName =
  | "review-files"
  | "globe"
  | "chat-plus"
  | "puzzle"
  | "check-circle"
  | "photos"
  | "lists"
  | "scroll"
  | "nav"
  | "form"
  | "mobile"
  | "components"
  | "controls"
  | "gestures"
  | "physics"
  | "animation"
  | "image"
  | "canvas"
  | "tailwind"
  | "styles"
  | "text"
  | "media"
  | "system"
  | "storage"
  | "stocks"
  | "chat"
  | "smile"
  | "clock"
  | "calendar"
  | "person"
  | "people"
  | "leaf"
  | "food"
  | "car"
  | "ball"
  | "bulb"
  | "heart"
  | "flag"
  | "chevron"
  | "pipette"
  | "chevron-up"
  | "chevron-down"
  | "back"
  | "check"
  | "plus"
  | "minus"
  | "arrow-up"
  | "arrow-down"
  | "arrow-left"
  | "arrow-right"
  | "enter"
  | "play"
  | "pause"
  | "search"
  | "star"
  | "bell"
  | "spark"
  | "sidebar"
  | "sun"
  | "moon"
  | "undo"
  | "volume-low"
  | "volume-high"
  | "volume-off"
  | "code"
  | "sliders"
  | "stepper"
  | "otp"
  | "panel-bottom"
  | "replace"
  | "replace-all"
  | "diagnostics"
  | "close"
  | "copy"
  | "trash"
  | "share"
  | "download"
  | "link"
  | "eye"
  | "eye-off"
  | "mail"
  | "lock"
  | "merge"
  | "checkbox"
  | "radio"
  | "switch"
  | "tabs"
  | "select"
  | "collapsible"
  | "progress"
  | "chart"
  | "layers"
  | "document"
  | "richtext"
  | "diff"
  | "table"
  | "menu"
  | "dock"
  | "header"
  | "terminal"
  | "popover"
  | "tooltip"
  | "sheet"
  | "button"
  | "maximize-pane"
  | "restore-pane"
  | "external"
  | "browser-pointer"
  | "reload"
  | "inspect-cursor"
  | "camera"
  | "folder"
  | "folder-open"
  | "file"
  | "tree"
  | "hamburger";
export type AppPage =
  | "chats"
  | "devices"
  | "settings"
  | "features"
  | "plugins"
  | "terminal"
  | "files"
  | "git"
  | "schedules"
  | `library:${string}`
  | "providers"
  | `plugin:${string}`;

export type Navigation = (page: AppPage) => void;

export type SessionTab =
  | "trajectory"
  | "changes"
  | "files"
  | "progress"
  | "context"
  | "subagents"
  | "jobs";

export type WorkspaceTab = SessionTab | "terminal" | "browser" | `plugin:${string}` | "new";

export interface NotificationTarget {
  owner: string;
  mode: string;
  path: string[];
}

export interface NotificationEvent {
  target: NotificationTarget;
  eventId: string;
  title: string;
  body: string;
  kind?: AlertKind;
  preference?: string;
  requestId?: string;
  publicText?: string;
  urgent?: boolean;
  // Shared only by sources reporting the same underlying session update.
  sessionUpdate?: [string, number];
}
export type PublishNotification = (
  event: NotificationEvent,
  eligible: () => boolean,
) => Promise<boolean>;

export interface PluginMeta {
  id: string;
  packageName: string;
  installSpec?: string;
  /** Provider routes managed by this package and unavailable while disabled. */
  modelProviderPrefixes?: readonly string[];
  auxiliaryModels?: Readonly<Record<string, { zh: string; en: string }>>;
  /** Supplied by the Host. Only offer a package if the Host actually lists it. */
  hostProvided?: boolean;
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
  /** Dedicated workspace whose sessions belong to a separate conversation mode. */
  modeWorkspaceSuffix?: string;
  title: { zh: string; en: string };
  description: { zh: string; en: string };
  icon: IconName;
  cardIconSize?: number;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  status: string;
  writeScope: string[];
}

export interface TeamTask {
  id: string;
  description?: string | null;
  ready?: boolean | null;
  title: string;
  assignee: string | null;
  status: string;
  dependsOn: string[];
  conflictWarning: string | null;
}

export interface TeamMessage {
  id: string;
  from: string;
  to: string;
  content: string;
  timestamp: number;
}

export interface TeamState {
  failure?: string | null;
  lastUsed?: boolean | null;
  enabled: boolean;
  members: TeamMember[];
  tasks: TeamTask[];
  messages: TeamMessage[];
}

export type PluginRequirement =
  | string
  | { name: string; components?: readonly string[] }
  | Pick<PluginMeta, "packageName" | "hostRowId" | "embeddedIn" | "requiredRows">;
export interface PluginDependencies {
  plugins?: readonly PluginRequirement[];
  services?: readonly string[];
}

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
    publish: PublishNotification,
    activity?: (notice: Activity | null) => void,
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
  create(
    store: DshStore,
    onNavigate: () => void,
    openCreator: () => void,
  ): WorkspaceProviderController;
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
  notificationOptions?: readonly NotificationOption[];
  notificationFilter?: (store: DshStore) => (session: SessionSummary) => boolean;
  renderIcon?: PluginIcon;
  workspaceSlot?: WorkspaceSlot;
  workspaceProvider?: WorkspaceProvider;
  meta: PluginMeta;
  mountPoints: readonly PluginMountPoint[];
  palette?: {
    kind: string;
    modelProviders?: Record<
      string,
      {
        name: string;
        icon: (size: number) => JSX.Element;
        replacesDefaultOf?: string;
      }
    >;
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

export type DetailData = {
  store: DshStore;
  t: (zh: string, en: string) => string;
  data: () => Data<"workspace", unknown>;
  now: () => number;
};

export interface WorkspaceActivity {
  id: string;
  title: string;
  status: "attention" | "running" | "done";
  updatedAt: number;
}

export interface WorkspaceResources {
  renderSection(props: {
    store: DshStore;
    open(id: string): void;
    close(id: string): void;
  }): JSX.Element;
  renderIcon(props: { store: DshStore; id?: string; size: number; tint: string }): JSX.Element;
}

export interface WorkspaceSlot {
  tab: `plugin:${string}`;
  commands: string[];
  agents?: boolean;
  display: [IconName, string, string];
  resources?: WorkspaceResources;
  render(props: {
    model: DetailData;
    initialValue?: string;
    resourceId?: string;
    bindResource?(id: string): void;
    active: () => boolean;
    agent?: { parentSessionId: string; childSessionId: string };
    agentTitle?: string;
    title(value: string): void;
    revealMain(): void;
  }): JSX.Element;
}

export type TuiScene =
  | "launchpad"
  | "chat"
  | "supervisor"
  | "tree"
  | "trajectory"
  | "settings"
  | "onboarding"
  | "terminal"
  | "schedules"
  | "devices"
  | "providers"
  | `plugin:${string}`
  | "plugins";

export type TuiPanelId =
  | "todo"
  | "info"
  | "jobs"
  | `plugin:${string}`
  | "trace"
  | "agents"
  | "workspace"
  | "plugins";

export interface TuiPanelSpec {
  id: TuiPanelId;
  num: string;
  short: string;
  label: string;
}

export interface Surface {
  store: DshStore;
  panel: Data<"panel", { bind(handler: (key: string) => boolean): void }>;
  t: (en: string, zh: string) => string;
  width: () => number;
  rows: () => number;
  scroll: (by: number) => void;
  hint: (read: () => string) => void;
  onScene?: (scene: TuiScene) => void;
  onOpenTrajectory: () => void;
}

export interface PanelSlot extends TuiPanelSpec {
  commands: string[];
  labels: [string, string];
  attachmentWarning?: [string, string];
  create(
    store: DshStore,
    visible: () => boolean,
  ): {
    pending?(): boolean;
    submit?(text: string, available: boolean): void;
    render(ctx: Surface): JSX.Element;
  };
}

export interface TuiOverlayChoice {
  label: string;
  confirm?: boolean;
  run?: () => void;
  secret?: { valid: () => boolean; submit: (value: string) => void };
}

export interface TuiManager {
  loading(): boolean;
  error(): string;
  refresh(): void;
  fields(): string[];
  defaults(): Record<string, string>;
  save(values: Record<string, string>): Promise<boolean>;
  entries(): {
    title: string;
    detail?: string;
    actions: { label: string; run(): void; confirm?: boolean }[];
  }[];
  panelEntries(): { id: string; label: string; detail: string }[];
}

export interface TuiPluginAdapter {
  panelSlot?: PanelSlot;
  management?: {
    id: string;
    title: string;
    configure: [string, string];
    create(store: DshStore): TuiManager;
  };
  overlay?: {
    id: string;
    drafts?: boolean;
    choices: (store: DshStore, close: () => void) => TuiOverlayChoice[];
  };
  meta: PluginMeta;
  mountPoints: readonly ("tui.side-panel" | "tui.management")[];
}

export type PluginCommand = {
  name: string;
  meta: PluginMeta;
  aliases?: string[];
  usage?: string;
} & (
  | { overlay?: undefined; run?: (arg: string) => boolean }
  | { overlay: `plugin:${string}`; start(): void }
);

type MenuAction = (props: { icon: IconName; label: string; run: () => void }) => JSX.Element;
type Action = { active(): boolean; render(): JSX.Element };
type ComposerAction = Action & { width(): number; cancel(): void };
// An editor can own a draft independently of the host's current transcript.
export interface ComposerEditor {
  testID: string;
  blocked(): boolean;
  owner(): string;
  value(): string;
  change(value: string): void;
}
export interface ActionExtension {
  watch?(store: DshStore): void;
  beforeSend?(): void;
  composer?(store: DshStore, editor: ComposerEditor): ComposerAction;
  message?(
    store: DshStore,
    item: () => TranscriptItem,
    button: () => ViewStyle,
  ): Action & { menu?(action: MenuAction): JSX.Element };
  pending?(store: DshStore, prompt: () => QueuedMessage, button: () => ViewStyle): JSX.Element;
}

type TerminalStyle = { bold: string; muted: string; line: TextStyle };
export interface TerminalAction {
  beforeSend?(): void;
  terminal?(
    store: DshStore,
    editor: ComposerEditor,
    style: TerminalStyle,
  ): { active(): boolean; cancel(): void; render(): JSX.Element };
}
export interface TerminalOverlayProps {
  store: DshStore;
  rows: () => number;
  onClose: () => void;
}

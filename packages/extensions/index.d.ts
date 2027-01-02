import type { HostUI } from "./ui";
import type { JSX } from "nsh";
import type {
  SlotName,
  ActionExtension,
  AppPluginAdapter,
  PluginCommand,
  TuiPluginAdapter,
  TerminalAction,
  TerminalOverlayProps,
  PluginDependencies,
  ComposerEditor,
  TeamState,
} from "./adapters";
export type * from "./adapters";
export type * from "./ui";

export type Dispose = () => void;
export interface PluginHttpOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
  query?: Record<
    string,
    string | number | boolean | readonly (string | number | boolean)[] | null | undefined
  >;
  headers?: Record<string, string>;
  body?: unknown;
}
export interface PluginHttpError extends Error {
  status: number;
  body: unknown;
  code?: string;
}
/** A host can refine snapshot payloads by declaration merging. The published
 * contract is the minimum required of each binding. */
export interface HostData {}
export type Data<Key extends string, Contract> =
  HostData extends Record<Key, infer Value extends Contract> ? Value : Contract;
export type DshStore = Data<"store", StoreContract>;
export type SessionSummary = Data<"session", SessionSnapshot>;
export type TranscriptItem = Data<"item", MessageSnapshot>;
export type QueuedMessage = Data<"queued", QueueSnapshot>;
export type Bundle = Data<"bundle", BundleSnapshot>;
export interface StoreContract {
  management: {
    bundles(): readonly BundleSnapshot[];
    plugins(): readonly {
      entryId: string;
      moduleName: string;
      enabled: boolean;
      fiberPhase?: string;
    }[];
  };
  extensions: {
    settings(): readonly { id: string; setting: ExtensionSetting }[];
  };
  overlay: { set(value: `plugin:${string}` | null): void };
  activeSessionId(): string | null | undefined;
  deviceScope(): string;
  engineReady(): boolean;
  settings(): { lang: string };
  sessions(): readonly SessionSummary[];
  transcript(): { model: string; items: readonly TranscriptItem[]; running: boolean };
  currentModel(): { id: string; provider: string } | undefined;
  modelSelected(id: string, provider: string, model: string): void;
  draftSetup(): { model?: ModelSelection };
  chooseSetup(pick: { model?: ModelSelection }): void;
  conversation(): { team: TeamState; backend: string };
  draftGeneration(): number;
  syncing(): boolean;
  syncError(): string;
  sending(): boolean;
  runtime(): { connected: boolean };
  refreshActiveTranscript(): unknown;
  sessionProvider(): string | undefined;
  draft: { (): string; set(value: string): void };
  sendPrompt(text?: string, mode?: Delivery): unknown;
  showNotice(title: string, detail: string, level?: "info" | "success" | "warning" | "error"): void;
}
export interface BundleSnapshot {
  official?: boolean;
  incompatible?: boolean;
  availability?: string;
  error?: unknown;
  rows?: readonly { rowId: string; entryId?: string; moduleName?: string }[];
  name: string;
  version?: string;
  installed: boolean;
  enabled: boolean;
  dshNsh?: { id: string; root: string };
}
export interface SessionSnapshot {
  id: string;
  parentSessionId: string | null;
  title: string;
  preview: string;
  backend: string;
  pinned: boolean;
  archived: boolean;
  unread: boolean;
  updatedAt: number;
}
export interface MessageSnapshot {
  id: string;
  text: string;
  role: string;
  turn: number;
  streaming: boolean;
  attachments: unknown[];
}
export interface QueueSnapshot {
  id: string;
  requestId: string;
  inboxId: string | null;
  sourceKind: string;
  failed: boolean;
}
type Props = Record<string, unknown>;
type RenderSlot = (props: {
  name: string;
  store: DshStore;
  owner?: Props;
  entryKey?: string;
  children?: JSX.Element;
}) => JSX.Element;
export interface SlotProps extends Props {
  library?: {
    Sections: (props: import("./adapters").LibrarySectionProps & { page: string }) => JSX.Element;
    ItemExtras: (props: import("./adapters").LibraryItemProps & { page: string }) => JSX.Element;
    single: () => boolean;
    narrow: () => boolean;
    install: (item: Bundle) => void;
  };
  openPanel?: (id: string) => void;
  activePanel?: string;
  openPane?: (pane: { key: string; title: string }) => void;
  locked?: boolean;
  dismiss?: () => void;
  reportFailure?: (message: string) => void;
  provider?: {
    id: string;
    provider: string;
    displayName: string;
    settingsNs: string;
    settingsPath: readonly string[];
    active: boolean;
    enabled: boolean;
    description?: string;
  };
  configured?: boolean;
  keyConfigured?: boolean;
  refresh?: () => void;
  store: DshStore;
  sessionId: string | null | undefined;
  Slot: RenderSlot;
  item?: TranscriptItem;
  session?: SessionSummary;
  bundle?: Bundle;
  rail?: boolean;
  compact?: boolean;
  text?: string;
  close?: () => void;
  children?: JSX.Element;
  matched?: unknown;
}
export type SlotComponent = (props: SlotProps) => JSX.Element;
export interface SlotOptions {
  /** For settings.models.provider-card only. The key is the provider ID. */
  provider?: ProviderRegistration;
  name: SlotName | (string & {});
  id?: string;
  key?: string;
  order?: number;
  priority?: number;
  scope?: "root" | "session" | "session-maybe";
  select?(owner: SlotProps): unknown;
  inject?(owner: SlotProps): Props;
  children?: Record<
    string,
    {
      kind: "single" | "list" | "chain" | "keyed" | "hoc";
      scope: NonNullable<SlotOptions["scope"]>;
    }
  >;
}
export type ProviderCapability =
  | "chat"
  | "image"
  | "video"
  | "tool"
  | "asr"
  | "tts"
  | "realtime"
  | "embedding"
  | "text2music"
  | "decision";
export interface ProviderInfo {
  id: string;
  name: string;
  enabled: boolean;
  configured?: boolean;
  capabilities: ProviderCapability[];
  destination: `provider:${string}`;
}
export interface ProviderRegistration {
  name: string;
  settingsNs?: string;
  settingsPath?: readonly string[];
  description?: string;
  icon?: string;
  logo?: string;
  /** Initial state. Without enabled/setEnabled the device stores explicit changes. */
  defaultEnabled?: boolean;
  /** Return undefined until the plugin has an explicit preference. */
  enabled?(): boolean | undefined;
  /** Persist the preference in the plugin and update enabled() after success. */
  setEnabled?(enabled: boolean): void | Promise<void>;
  configured?(): boolean | undefined;
  capabilities?: readonly ProviderCapability[];
  models?(): readonly ProviderModelOption[];
  /** Read the confirmed group for the current session from the provider's reactive state. */
  currentBillingGroup?(selection: { sessionId: string; model: string }): string | undefined;
  /** Use a bare model ID. A null session is a draft, replayed with its ID before first send. */
  selectBillingGroup?(selection: {
    sessionId: string | null;
    model: string;
    group: string;
  }): Promise<void>;
  /** Map a cached Host route to its directory ID and fallback capability. */
  resolveModel?(routeId: string): Pick<ProviderModelOption, "id" | "capability"> | undefined;
  saveModels?(models: readonly ProviderModelOption[]): void | Promise<void>;
  refreshModels?(): void | Promise<void>;
  modelsBusy?(): boolean;
  modelsError?(): string | undefined;
}
export interface ProviderModelOption extends Omit<ProviderModelInfo, "provider"> {
  billingGroups?: readonly BillingGroup[];
  contextWindow?: number;
  maxTokens?: number;
  input?: readonly string[];
}
export interface BillingGroup {
  group: string;
  ratio?: string | number;
}
export interface ProviderModelInfo {
  /** Display a directory entry without offering edits or an enable switch. */
  readOnly?: boolean;
  id: string;
  name: string;
  provider: string;
  capability: ProviderCapability;
  enabled: boolean;
}
export interface ProviderService {
  refresh(): Promise<void>;
  destination(id: string): `provider:${string}`;
  list(filter?: { capability?: ProviderCapability; enabled?: boolean }): Promise<ProviderInfo[]>;
  models(filter?: {
    provider?: string;
    capability?: ProviderCapability;
    enabled?: boolean;
  }): Promise<ProviderModelInfo[]>;
}
export interface Services {
  slots: ExtensionContext["slots"];
  modelDirectories: ModelDirectoryResolver;
  providers: ProviderService;
  bot: { sessionIds(): string[] };
  speech: { canPlay(): boolean; stop?(): void };
  speechInput: SpeechInputService;
  [name: string]: unknown;
}
export interface SpeechInputService {
  ready(): boolean;
  provider(): { id: string; name: string; location: "host-local" | "cloud" } | undefined;
  refresh(): Promise<unknown>;
  stop(): void;
  claim(cancel: Dispose): Dispose;
  record(editor: ComposerEditor): {
    active(): boolean;
    eligible(): boolean;
    levels(): number[];
    phase(): "idle" | "starting" | "recording" | "transcribing";
    start(): Promise<void>;
    cancel(): void;
    finish(): Promise<void>;
  };
}

export type Delivery = "steer" | "queue" | "interrupt";
export interface OutgoingMessage {
  sessionId: string | null;
  text: string;
  mode: Delivery;
  attachmentCount: number;
}
export interface ModelSelection {
  provider: string;
  model: string;
  reasoningEffort?: string;
}
export interface ModelDirectoryState {
  readonly current: ModelSelection | null;
  readonly pending: ModelSelection | null;
  readonly routable: boolean | null;
  readonly groups: readonly {
    id: string;
    models: readonly { id: string; name: string; efforts: readonly string[] }[];
  }[];
  readonly failures: readonly string[];
  readonly status: "idle" | "loading" | "ready" | "selecting" | "error";
  readonly error: string | null;
}
export interface ModelDirectory {
  readonly store: {
    getSnapshot(): ModelDirectoryState;
    subscribe(listener: () => void): Dispose;
  };
  load(): Promise<ModelDirectoryState>;
  select(
    selection: ModelSelection,
  ): Promise<
    { ok: true; value: undefined } | { ok: false; error: { code: string; message: string } }
  >;
}
export interface ModelDirectoryResolver {
  /** A null session identifies the current unsent draft. */
  directoryFor(sessionId: string | null | undefined): ModelDirectory;
  refreshCatalog(): Promise<void>;
}
export interface ExtensionEvents {
  "message/before-send": (
    message: Readonly<OutgoingMessage>,
  ) => void | false | Partial<Pick<OutgoingMessage, "text" | "mode">>;
  "message/sent": (
    message: Readonly<OutgoingMessage & { sessionId: string; requestId: string }>,
  ) => void;
  "model/changed": (model: Readonly<ModelSelection & { sessionId: string | null }>) => void;
  "session/changed": (sessionId: string | null) => void;
  dispose: () => void;
}
type SettingControl<T> = {
  id: string;
  title: string;
  get(): T;
  set(value: T): void | Promise<void>;
};
/** Public, non-secret settings eligible for suggestions by the current model. */
export type ExtensionSetting =
  | (SettingControl<boolean> & { kind: "switch" })
  | (SettingControl<string> & { kind: "choice"; options: readonly (readonly [string, string])[] })
  | (SettingControl<number> & { kind: "number"; min: number; max: number; step: number });
export type Injected<K extends string> = ExtensionContext & Pick<Services, K>;
export type Dependencies<K extends string = string> = Omit<PluginDependencies, "services"> & {
  services?: readonly K[];
};
export interface ExtensionContext {
  readonly [name: string]: unknown;
  readonly packageName: string;
  readonly isActive: () => boolean;
  on<K extends keyof ExtensionEvents>(name: K, listener: ExtensionEvents[K]): Dispose;
  readonly services: Readonly<Partial<Services>>;
  provide<K extends string>(name: K, value: Services[K]): Dispose;
  inject<K extends string = never>(
    dependencies: readonly K[] | Dependencies<K>,
    start: (ctx: Injected<K>) => Dispose | void,
  ): Dispose;
  store: DshStore;
  ui: HostUI;
  effect(start: () => Dispose | void): Dispose;
  /** Same-host DSH routes return the decoded body. Non-2xx replies throw PluginHttpError. */
  request<T>(path: `/${string}` | `api/${string}`, options?: PluginHttpOptions): Promise<T>;
  request<T>(action: string, args?: Record<string, unknown>): Promise<T>;
  slots: {
    register(options: SlotOptions, component: SlotComponent): Dispose;
    registerFactory(
      options: SlotOptions & { scope: NonNullable<SlotOptions["scope"]> },
      component: SlotComponent,
    ): Dispose;
    inject(name: string, start: () => Dispose | void): Dispose;
    factory(name: string): (SlotOptions & { component: SlotComponent }) | undefined;
    Slot: RenderSlot;
  };
  app: { register(adapter: AppPluginAdapter): Dispose };
  tui: { register(adapter: TuiPluginAdapter): Dispose };
  commands: { register(command: PluginCommand): Dispose };
  actions: { register(actions: ActionExtension): Dispose };
  settings: { register(setting: ExtensionSetting): Dispose };
  terminal: {
    register(action: TerminalAction): Dispose;
    overlay(
      name: `plugin:${string}`,
      render: (props: TerminalOverlayProps) => JSX.Element,
    ): Dispose;
  };
}
export interface ExtensionPlugin<K extends string = never> {
  inject?: Dependencies<K>;
  apply(ctx: Injected<K>): Dispose | void;
}
export interface DshNshAPI {
  onEnabled(id: string, apply: (ctx: ExtensionContext) => Dispose | void): Dispose;
  onEnabled<K extends string = never>(id: string, plugin: ExtensionPlugin<K>): Dispose;
}

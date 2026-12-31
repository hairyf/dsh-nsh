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
} from "./adapters";
export type * from "./adapters";
export type * from "./ui";

export type Dispose = () => void;
export interface DshStore {
  activeSessionId(): string | null | undefined;
  deviceScope(): string;
  engineReady(): boolean;
  settings(): { lang: string };
  showNotice(title: string, detail: string, level?: "info" | "success" | "warning" | "error"): void;
}
export interface Bundle {
  name: string;
  version?: string;
  installed: boolean;
  enabled: boolean;
  dshNsh?: { id: string; root: string };
}
export interface SessionSummary {
  id: string;
  title: string;
  preview: string;
  backend: string;
  pinned: boolean;
  archived: boolean;
  unread: boolean;
  updatedAt: number;
}
export interface TranscriptItem {
  id: string;
  text: string;
  role: string;
  turn: number;
  streaming: boolean;
  attachments: unknown[];
}
export interface QueuedMessage {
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
export interface ProviderModelInfo {
  id: string;
  name: string;
  provider: string;
  capability: ProviderCapability;
  enabled: boolean;
}
export interface ProviderService {
  destination(id: string): `provider:${string}`;
  list(filter?: { capability?: ProviderCapability; enabled?: boolean }): Promise<ProviderInfo[]>;
  models(filter?: {
    provider?: string;
    capability?: ProviderCapability;
    enabled?: boolean;
  }): Promise<ProviderModelInfo[]>;
}
export interface Services {
  providers: ProviderService;
  bot: { sessionIds(): string[] };
  speech: { canPlay(): boolean; stop?(): void };
  [name: string]: unknown;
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
  readonly packageName: string;
  readonly services: Readonly<Partial<Services>>;
  provide<K extends string>(name: K, value: Services[K]): Dispose;
  inject<K extends string = never>(
    dependencies: readonly K[] | Dependencies<K>,
    start: (ctx: Injected<K>) => Dispose | void,
  ): Dispose;
  store: DshStore;
  ui: HostUI;
  effect(start: () => Dispose | void): Dispose;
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
export interface DshNshAPI {
  onEnabled(id: string, apply: (ctx: ExtensionContext) => Dispose | void): Dispose;
  onEnabled<K extends string = never>(
    id: string,
    plugin: {
      inject?: Dependencies<K>;
      apply(ctx: Injected<K>): Dispose | void;
    },
  ): Dispose;
}

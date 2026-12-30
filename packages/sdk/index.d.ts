import type { HostUI } from "@dsh-nsh/ui";
import type { JSX } from "nsh";
import type { dshSlots } from "./slots";
import type {
  ActionExtension,
  AppPluginAdapter,
  PluginCommand,
  TuiPluginAdapter,
} from "./adapters";
export type * from "./adapters";

export type Dispose = () => void;
export type SlotName = keyof typeof dshSlots;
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
  children?: Record<string, (typeof dshSlots)[SlotName]>;
}
export interface ExtensionContext {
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
}
export type DshNshContext = ExtensionContext;
export interface ExtensionDefinition {
  id: string;
  packageName: string;
  apply(context: ExtensionContext): Dispose | void;
}
export interface ExtensionHost {
  define(definition: ExtensionDefinition): Dispose;
}
export function defineExtension(definition: ExtensionDefinition): (host: ExtensionHost) => Dispose;

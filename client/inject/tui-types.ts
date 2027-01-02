import type { DshStore } from "../shared/app-store";
import type { PluginMeta } from "./types";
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
  panelSlot?: import("./panels").PanelSlot;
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

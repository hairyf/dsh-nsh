import type { DshStore } from "../shared/app-store";
import type { PluginMeta } from "./types";
export interface TuiOverlayChoice {
  label: string;
  confirm?: boolean;
  run?: () => void;
  secret?: { valid: () => boolean; submit: (value: string) => void };
}

export interface TuiPluginAdapter {
  panelSlot?: import("./panels").PanelSlot;
  overlay?: {
    id: string;
    drafts?: boolean;
    choices: (store: DshStore, close: () => void) => TuiOverlayChoice[];
  };
  meta: PluginMeta;
  mountPoints: readonly "tui.side-panel"[];
}

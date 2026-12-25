import type { TuiPanelSpec } from "../types/navigation";
export const CELL_WIDTH = 8;
export const CELL_HEIGHT = 16;
export const TUI_PANELS: TuiPanelSpec[] = [
  { id: "todo", num: "1", short: "todo", label: "Goal & Todos" },
  { id: "info", num: "2", short: "info", label: "Session Info" },
  { id: "jobs", num: "3", short: "jobs", label: "Jobs" },
  { id: "btw", num: "4", short: "btw", label: "BTW" },
  { id: "trace", num: "5", short: "trace", label: "Trajectory" },
  { id: "agents", num: "6", short: "agents", label: "Subagents & Team" },
  { id: "workspace", num: "7", short: "ws", label: "Workspace & Git" },
  { id: "plugins", num: "8", short: "plugins", label: "Skills & Plugins" },
  { id: "timeline", num: "9", short: "timeline", label: "Timeline" },
];

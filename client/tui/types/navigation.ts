export type TuiScene = "launchpad" | "chat" | "supervisor" | "tree" | "trajectory"
  | "settings" | "onboarding" | "terminal" | "schedules" | "devices"
  | "providers" | "mcp" | "plugins";

export type TuiPanelId = "todo" | "info" | "jobs" | `plugin:${string}` | "trace" | "agents"
  | "workspace" | "plugins" | "timeline";

export interface TuiPanelSpec {
  id: TuiPanelId;
  num: string;
  short: string;
  label: string;
}

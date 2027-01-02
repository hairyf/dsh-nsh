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

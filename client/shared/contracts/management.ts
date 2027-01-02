// Host catalog rows stay intact: schedule/update compares the stored record,
// and schedule/edit and connectors mutations compare revisions.
export type TaskTarget =
  | { kind: "session"; sessionId: string }
  | { kind: "new" | "new_once"; sessionId?: string; create?: { workspaceId?: string; cwd?: string; agentPreset?: string } };
export interface Task {
  id: string; title?: string; prompt: string; kind: string; status?: string;
  sessionId?: string; target?: TaskTarget; updatedAt?: string; scheduledAt?: string;
  time?: string; timeZone?: string; expression?: string; weekdays?: number[]; everySeconds?: number;
  rrule?: string; nextRunAt?: string; deliveryFloorEndsAt?: string; executionActive?: boolean;
  lastDelivery?: { deliveredAt: string; targetSessionId?: string; messageId?: string };
}
export type Timing =
  | { kind: "rrule"; rrule: string }
  | { kind: "cron"; cron: { expression: string; time_zone: string } }
  | { kind: "every"; every_seconds: number }
  | { kind: "daily"; daily: { time: string; time_zone: string } }
  | { kind: "weekly"; weekly: { time: string; time_zone: string; weekdays: number[] } }
  | { kind: "at"; at: { date: string; time: string; time_zone: string } };
export type TaskSave = { title: string; prompt: string; timing: Timing; target: TaskTarget }
  | { task: Task; patch: { title?: string; prompt?: string; timing?: Timing; target?: TaskTarget; active?: boolean } };
export interface TaskHistory {
  records: { scheduledAt?: string; deliveredAt?: string; prompt?: string; targetSessionId?: string }[];
  nextBefore?: string; earlierRecordsPruned?: boolean;
}

type LocalText = string | Record<string, string>;
type PluginMeta = { title?: LocalText; description?: LocalText };
type PluginError = { code: string; diagnostic?: string };
export interface PluginRow {
  patchId?: string;
  diagnostic?: string;
  entryId: string; moduleName: string; meta?: PluginMeta; enabled: boolean; fiberPhase?: string; readOnlyReason?: string;
}
export interface Bundle {
  dshNsh?: { id: string; root: string };
  name: string;
  enabled: boolean;
  installed: boolean;
  optional: boolean;
  listedByDefault?: boolean;
  removable: boolean;
  official: boolean;
  update?: "registry" | "git";
  incompatible?: boolean;
  availability: string;
  version?: string;
  description?: string;
  readOnlyReason?: string;
  error?: PluginError;
  installTarget?: { spec: string; version: string };
  meta?: PluginMeta;
  rows: { entryId?: string; rowId: string; moduleName: string; meta?: PluginMeta }[];
  overrides?: string[];
}
export type PluginUpdate = {
  name: string;
  current: string;
  version: string;
  engine: string;
  registry?: string | null;
};
export interface PluginResult {
  application: "applied" | "restart-required" | "overridden" | "cancelled" | "failed";
  restartReason?: string; error?: PluginError; pendingBuilds?: string[]; warnings?: string[];
}

export type McpField = { key: string; value: string; secret: boolean; ref?: string };
export interface McpDraft {
  name: string; transport: "stdio" | "streamable-http"; url: string; headers: McpField[];
  command: string; args: string[]; env: McpField[]; cwd: string;
  auth: "none" | "token" | "oauth"; token: string; tokenRef?: string; clientId: string; scope: string;
}
export interface McpServer {
  id: string; name: string; inherited: boolean; state: "on" | "off" | "failed"; error?: string;
  raw?: { transport: string; url?: string; headers?: Record<string, string>; command?: string;
    args?: string[]; env?: Record<string, string>; cwd?: string; oauth?: { clientId?: string; scope?: string } };
}
export type McpList = { available: true; revision: string; servers: McpServer[] } | { available: false } | null;
export interface McpStatus {
  name: string; configured: boolean; status: { state: string; reason?: string; lastError?: string; toolCount?: number };
}
export type McpImport = { id: string; digest: string; name: string; disabled: boolean; project?: string;
  command?: string; blocked?: { kind: string; detail?: string } };
export type McpSource = { kind: string; path: string; state: string; reason?: string; servers?: McpImport[] };
export type McpImportResult = { id: string; status: "imported" | "skipped" | "failed"; message?: string };

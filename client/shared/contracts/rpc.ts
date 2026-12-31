import type { ProviderModel, ProviderRequest, ProviderSnapshot, ProviderTest } from "../providers";
import type { ProviderAuthRpc } from "../provider-auth";
import type { AccountRpc } from "./account";
import type { DraftImage, ImageReceipt } from "../prompt-images";
import type { GatewayRpcMap } from "./gateway";
import type { RemoteAccountRpc } from "./remote-account";
import type {
  Bundle,
  McpDraft,
  McpImport,
  McpImportResult,
  McpList,
  McpSource,
  McpStatus,
  PluginResult,
  PluginRow,
  PluginUpdate,
  Task,
  TaskHistory,
  TaskSave,
} from "./management";
import type {
  AppSettings, BackgroundJob, ChannelTestResult,
  DoctorReport, FileEntry, GitStatusInfo, ReviewSnapshot, GoalState, HostCommandEntry, JsonValue, McpServerEntry,
  MessageFeedback, MigrationPreview, MigrationResult, ModelCatalogEntry, ModelChannel,
  PairedComputer, PluginEntry, QueuedMessage, RemoteHost, RuntimeStatus, ServerEvent,
  SessionFolder, SessionSummary, SessionTreeNode, ShareReplayPackage, SkillEntry,
  TerminalSessionInfo, TodoItem, TrajectoryState,
  TranscriptState, WorkspaceRecord,
} from "./models";

export interface InstalledSkill extends SkillEntry {
  source: "user" | "project" | "host";
  enabled: boolean;
  manageable: boolean;
  toggleable?: boolean;
  readable?: boolean;
  repository?: string;
}

export interface SkillSource {
  id: string;
  name: string;
  provider: "skills-sh" | "skillhub";
  url: string;
  enabled: boolean;
}

export interface MarketSkill {
  id: string;
  name: string;
  description: string;
  source: string;
  sourceId: string;
  marketName: string;
  installs: number;
  url: string;
}

type SkillScope = { cwd?: string | null; sessionId?: string | null };

export interface ArchiveActivity {
  kind: string;
  items?: Array<{ id: string; label?: string }>;
}

export interface CatalogOption {
  id: string;
  label: string;
  description: string;
}

export interface BootstrapSnapshot {
  version: string;
  inventoryDevice?: string | null;
  skipLaunchpad?: boolean;
  runtime: RuntimeStatus;
  settings: AppSettings;
  workspaces: WorkspaceRecord[];
  folders: SessionFolder[];
  sessions: SessionSummary[];
  channels: ModelChannel[];
  models: ModelCatalogEntry[];
  remoteHosts: RemoteHost[];
  pairedComputers?: PairedComputer[];
  terminals: TerminalSessionInfo[];
  shells: string[];
  git: GitStatusInfo;
  skills: SkillEntry[];
  commands?: HostCommandEntry[];
  presets: CatalogOption[];
  permissions: CatalogOption[];
}

export interface ShareCode {
  format: "dsh-nsh-share-v1";
  exportedAt: number;
  settings: AppSettings;
  plugins: PluginEntry[];
  mcpServers: McpServerEntry[];
  channels: ModelChannel[];
}

export interface DiagnosticsExport {
  exportedAt: number;
  doctor: DoctorReport;
  runtime: RuntimeStatus;
  config: ShareCode;
}

export interface LoggingSettings {
  level: "trace" | "debug" | "info" | "warn" | "error";
  includeSensitive: boolean;
}

export interface LoggingInfo extends LoggingSettings {
  dir: string;
  files: string[];
  crashes: { at: number; stage: string; reason: string; dir: string }[];
  recovery: {
    at: number;
    source: string | null;
    preserved: string;
    line: number;
    column: number;
  } | null;
}

type ModelPick = { provider: string; model: string; reasoningEffort?: string };
type CatalogSnapshot = Pick<BootstrapSnapshot, "models" | "skills" | "presets"> & {
  commands?: HostCommandEntry[];
  pending: boolean;
  selection: ModelPick | null;
  defaultPreset: string | null;
  errors: string[];
};

export type SettingsPatch = Partial<Omit<AppSettings, "sidePanel" | "statusBar">> & {
  sidePanel?: Partial<AppSettings["sidePanel"]>;
  statusBar?: Partial<AppSettings["statusBar"]>;
};

export interface CreateSessionParams {
  cwd?: string;
  title?: string;
  preset?: string;
  permission?: string;
  model?: string;
  setup?: { preset?: string; permission?: string; planMode?: boolean; model?: ModelPick };
  workspaceId?: string;
  folderId?: string;
  parentSessionId?: string;
}

export interface PromptParams {
  sessionId: string;
  requestId?: string;
  text: string;
  mode?: "now" | "steer" | "queue" | "interrupt";
  attachments?: JsonValue[];
}

type Session = { sessionId: string };
export type BranchOutcome = { id: string; leftQueued: number; queueStateUnknown: boolean };
type ById = { id: string };
type ReviewTarget = { cwd: string; sessionId?: string | null };
type ReviewScope = "all" | "staged" | "unstaged";
type Cwd = { cwd?: string };

export type FilePreviewRequest =
  | (Session & { attachmentId: string })
  | (Cwd & { path: string; sessionId?: string; source?: boolean })
  | { name: string; mediaType?: string; data: string };

export interface FilePreview {
  name: string;
  kind: "text" | "markdown" | "document" | "table" | "image" | "pdf" | "archive" | "audio" | "video" | "binary";
  content: string;
  mediaType: string;
  size: number;
  truncated: boolean;
  rows?: string[][];
  sheets?: { name?: string | null; rows: string[][] }[];
  archiveEntries?: string[];
}

type Ok = { ok: true };
type NoParams = Record<string, never>;

type EnvironmentSettings = {
  commands?: Record<string, boolean>;
  proxy: string;
  memoryMb: number | null;
  mode: "auto" | "managed";
  installSource?: "auto" | "npm" | "npmmirror";
};
type EnvironmentReport = EnvironmentSettings & {
  appVersion: string;
  platform: string;
  tools: Array<{
    name: string;
    version: string | null;
    compatible: boolean;
    systemCompatible?: boolean;
    managed?: boolean;
    canSwitch?: boolean;
    source: "managed" | "system" | "missing" | "explicit";
    path: string | null;
  }>;
};
type CommandResult = Session & Ok & { commandId: string | null; text: string | null };
type SearchPage =
  | { status: "pending" | "retired" | "failed" | "unsupported" }
  | {
      status: "ready";
      items: (Session & { snippet: string })[];
      hasMore: boolean;
      indexing?: boolean;
    };
type PendingRequest = Session & { eventId: string; clientId?: string };
type Decision = "allowed-once" | "rejected" | "next";
type QuestionResponse = PendingRequest &
  (
    | { cancel: true }
    | { cancel?: false; answers: { id: string; selected: string[]; custom?: string }[] }
  );
type QueueEdit = Session &
  (
    | { op: "steer"; id: string }
    | { op: "remove"; id: string }
    | { op: "edit"; id: string; text: string }
    | { op: "clear" | "resume" }
  );
type GoalRef = { id: string; revision: number };
type GoalChange = Session & Partial<Omit<GoalState, "updatedAt">> & {
  ref?: GoalRef; action?: "create" | "edit" | "pause" | "resume" | "clear" | "complete"; maxGoalRounds?: number;
};
type TimelineReceipt = { action: "priority" | "delivery" }
  | { action: "remove"; removed: boolean; notified: boolean; draft?: boolean }
  | { action: "import"; tree: string; reused: boolean; notified: boolean }
  | { action: "control"; annotation: Record<string, unknown>; context: unknown; dispatch: boolean }
  | { action: "annotate"; annotation: Record<string, unknown>; context: unknown };
type TimelineEdit = Session & { tree?: string } & (
  | { action: "pause" | "resume" | "remove" }
  | { action: "priority"; taskId: string; priority?: number }
  | { action: "annotate"; taskId: string; note?: string }
);

// The raw key is write-only; the returned channel contains only apiKeyMasked.
export type SaveChannelParams = Pick<ModelChannel, "baseUrl"> &
  Partial<Omit<ModelChannel, "baseUrl" | "apiKeyMasked">> & { apiKey?: string };
type SaveHost = Pick<RemoteHost, "name" | "address"> &
  Partial<Omit<RemoteHost, "name" | "address" | "connected" | "latencyMs">>;
type McpMutation = ById & { revision: string };
type PluginSpec = { spec: string; registry?: string };
type PluginInstall = PluginSpec & {
  requestId?: string;
  enabled?: boolean;
  saveExact?: boolean;
  approvedBuilds?: string[];
};

// One entry per dispatch action: [params, successful value before transport wrapping].
export interface RpcMap extends ProviderAuthRpc, AccountRpc, GatewayRpcMap, RemoteAccountRpc {
  bootstrap: [NoParams, BootstrapSnapshot];
  "catalog/read": [{ sessionId?: string | null; preset?: string | null; cwd?: string | null; refresh?: boolean }, CatalogSnapshot];
  "skills/list": [SkillScope, InstalledSkill[]];
  "skills/inventory": [SkillScope, { items: InstalledSkill[]; systemError?: string }];
  "skills/detail": [SkillScope & { name: string }, { content: string }];
  "skills/market": [{ query?: string }, MarketSkill[]];
  "skills/marketPage": [{ query: string; sourceId?: string; cursor?: string }, {
    items: MarketSkill[];
    next: Record<string, string>;
    errors?: Record<string, { marketName: string; error: string }>;
  }];
  "skills/marketDetail": [{ id: string }, { content: string }];
  "skills/sources": [NoParams, SkillSource[]];
  "skills/saveSources": [{ sources: SkillSource[] }, SkillSource[]];
  "skills/install": [{ id: string }, InstalledSkill];
  "skills/import": [{ path: string }, InstalledSkill];
  "skills/importRepository": [{ url: string; requestId?: string }, InstalledSkill[]];
  "skills/importProgress": [{ requestId: string }, {
    stage: "pending" | "downloading" | "extracting" | "installing" | "done" | "failed";
    completed: number;
    total?: number;
  }];
  "skills/removeRepository": [{ url: string; names: string[] }, { ok: true }];
  "skills/toggle": [{ name: string; enabled: boolean; path?: string | null }, InstalledSkill];
  "skills/remove": [{ name: string; path?: string | null }, { ok: true }];
  "markdown/export": [{ title: string; markdown: string; format?: "md" | "json" | "svg" | "csv" }, { path: string }];
  "runtime/status": [NoParams, RuntimeStatus];
  "runtime/environment": [NoParams, EnvironmentReport];
  "runtime/environmentSave": [Partial<EnvironmentSettings>, EnvironmentReport];
  "runtime/environmentSource": [{ installSource: "npm" | "npmmirror" }, true];
  "runtime/proxyTest": [{ proxy: string }, { ok: true }];
  "runtime/updateCheck": [NoParams, { current: string; latest: string } | null];
  "runtime/updateApply": [{ current: string; latest: string }, RuntimeStatus];
  "runtime/updateProgress": [NoParams, { stage: string; percent: number }];
  "runtime/updateUseBaseline": [NoParams, true];
  "runtime/ensure": [{ safeMode?: boolean }, RuntimeStatus];
  "runtime/stop": [NoParams, RuntimeStatus];
  "runtime/doctor": [NoParams, DoctorReport];
  "runtime/diagnosticsExport": [NoParams, DiagnosticsExport];
  "runtime/loggingInfo": [NoParams, LoggingInfo];
  "runtime/loggingUpdate": [Partial<LoggingSettings>, LoggingInfo];
  "runtime/loggingRead": [{ name: string }, string];
  "runtime/loggingOpen": [NoParams, true];
  "runtime/loggingExport": [
    { includeSensitive: boolean; reveal?: boolean; download?: boolean },
    { path: string; revealed?: boolean; base64?: string },
  ];
  "settings/get": [NoParams, AppSettings];
  "settings/update": [SettingsPatch, AppSettings];
  "settings/reload": [NoParams, AppSettings];

  "sessions/list": [Cwd & { archivedMetadata?: boolean }, SessionSummary[]];
  "sessions/cached": [NoParams, SessionSummary[]];
  "sessions/create": [CreateSessionParams, SessionSummary];
  "sessions/requestId": [NoParams, string];
  "sessions/uploadImage": [Session & { name?: string; mediaType: string; data: string }, ImageReceipt];
  "sessions/uploadFile": [Session & { name: string; data: string }, ImageReceipt];
  "sessions/attachment": [Session & { attachmentId: string }, string];
  "clipboard/convertBitmap": [{ data: string }, DraftImage];
  "clipboard/droppedImage": [{ path: string }, DraftImage | null];
  "sessions/get": [Session, TranscriptState];
  "subagents/selectModel": [{parentSessionId:string; childSessionId:string} & ModelPick, RpcResult<"sessions/selectModel">];
  "subagents/get": [{parentSessionId:string; childSessionId:string}, TranscriptState];
  "subagents/prompt": [{parentSessionId:string; childSessionId:string; text:string; requestId?:string}, TranscriptState];
  "subagents/close": [{parentSessionId:string; childSessionId:string}, {ok:true}];
  "sessions/prompt": [PromptParams, TranscriptState];
  "sessions/cancel": [Session, Ok];
  "sessions/rename": [Session & { title: string }, Session & { title: string }];
  "sessions/pin": [Session & { value?: boolean }, Session & { flag: "pin"; value: boolean }];
  "sessions/archive": [Session & { value?: boolean; owner?: string; stopActivity?: boolean }, Session & ({ flag: "archive"; value: boolean } | { flag: "session-active"; owner: string; activity: ArchiveActivity[] })];
  "sessions/delete": [{ sessionIds: [string]; owner: string; archivedOnly?: boolean }, { deleted: number }];
  "sessions/openArchiveDirectory": [Session & { owner: string }, boolean];
  "sessions/searchArchive": [Session & { archivedOnly?: boolean }, { owner: string; canDelete: boolean }];
  "sessions/search":
    | [{ inventory: true }, { titles: [string, string][] }]
    | [{ query: string; han?: boolean; continuation?: boolean; inventory?: false }, ById];
  "sessions/searchPoll": [ById, SearchPage];
  "sessions/searchCancel": [ById, true];
  "sessions/fork": [Session & { seq?: number }, BranchOutcome];
  "sessions/tree": [Partial<Session>, SessionTreeNode[]];
  "sessions/export": [Session, Session & { markdown: string }];
  "sessions/copyReply": [Session & { index?: number }, { text: string }];
  "sessions/recap": [Session, { summary: string; suggestedTitle: string }];
  "sessions/clear": [Session, Ok];
  "sessions/compact": [Session, CommandResult];
  "sessions/executeCommand": [Session & { line: string }, CommandResult];
  "sessions/selectModel": [Session & ModelPick, Session & {
    provider: string; model: string; effort: string | null; reasoningEffort: string | null;
    defaultSave: { status: string; code: string | null } | null;
  }];
  "sessions/setPermission": [Session & { permission: string }, CommandResult & { permission: string }];
  "sessions/setPreset": [Session & { preset: string }, Session & { preset: string }];
  "sessions/setPlanMode": [Session & { active?: boolean }, CommandResult & { planMode: boolean }];
  "sessions/updateQueue": [QueueEdit, QueuedMessage[]];
  "sessions/recordFeedback": [Session & { text: string }, { recorded: true }];
  "sessions/feedback": [Session & { messageId: string } & (
    | { op: "ensure" }
    | { op: "put"; rating: MessageFeedback["rating"]; ifVersion: string | null }
    | { op: "delete"; ifVersion: string }
  ), (Ok | { ok: false; error: "version-conflict" }) & { value: MessageFeedback | null }];
  "sessions/saveDraft": [Session & { text?: string }, Ok];

  "approvals/respond": [PendingRequest & { decision: Decision }, Ok & { eventId: string; decision: Decision }];
  "questions/respond": [QuestionResponse, Ok & { eventId: string }];
  "goal/set": [GoalChange, { ref: GoalRef } | (GoalRef & { objective?: string; phase?: string; updatedAt?: number; activation?: "armed" | "disarmed" })];
  "todos/set": [Session & { todos?: TodoItem[] }, never];
  "timeline/edit": [TimelineEdit, TimelineReceipt];
  "trajectory/query": [Session & { query?: string }, TrajectoryState];
  "team/update": [Session & { enabled: boolean }, { ok: true; defaultSaved: boolean }];
  "jobs/list": [Session, BackgroundJob[]];
  "jobs/kill": [Session & { jobId: string }, boolean];

  "workspaces/list": [NoParams, WorkspaceRecord[]];
  "workspaces/createProjectFolder": [{ name: string }, { path: string }];
  "workspaces/create": [{ path: string; name?: string; execHostId?: string }, WorkspaceRecord];
  "workspaces/delete": [ById, Ok];
  "folders/create": [{ name: string; icon?: string }, SessionFolder];
  "folders/assign": [Session & { folderId?: string | null }, Ok];
  "folders/delete": [ById, Ok];
  "files/list": [Cwd & { path?: string; includeIgnored?: boolean }, FileEntry[]];
  "files/import": [
    { cwd: string; directory: string; paths: string[] },
    { successCount: number; failedFiles: { path: string; error: string }[]; copies: string[] },
  ];
  "files/image": [Cwd & { path: string; sessionId: string }, string];
  "files/preview": [FilePreviewRequest, FilePreview];
  "files/download": [FilePreviewRequest, { name: string; data: string }];
  "files/openAttachment": [Exclude<FilePreviewRequest, { path: string }>, true];
  "files/open": [
    { cwd: string; path: string; sessionId?: string; preference: NonNullable<AppSettings["fileLinkOpenBehavior"]> },
    { action: "inline_preview" | "opened_external" | "revealed_in_file_manager" },
  ];
  "files/manage": [
    { cwd: string; path: string; action: "createFile" | "createDirectory" | "rename" | "delete" | "copy"; name?: string; directory?: string },
    { path: string },
  ];
  "files/read": [Cwd & { path: string }, { path: string; content: string; truncated?:boolean; binary?:boolean }];
  "files/search": [Cwd & { query?: string; limit?: number }, FileEntry[]];
  "files/searchText": [Cwd & { query: string; limit?: number; sessionId?: string },
    { items: { path: string; line: number; snippet: string }[]; truncated: boolean }];
  "git/status": [Cwd, GitStatusInfo];
  "git/reviewStats": [{cwd:string}, {added:number;removed:number;files:number}];
  "git/review": [ReviewTarget & {scope:ReviewScope;ignoreWhitespace:boolean}, ReviewSnapshot];
  "git/reviewContext": [ReviewTarget & {scope:ReviewScope;path:string;start:number;end:number}, {lines:string[]}];
  "git/reviewStage": [ReviewTarget & {path:string;stage:boolean}, Ok];
  "git/reviewCommit": [ReviewTarget & {includeUnstaged:boolean;message:string;expected:string}, {hash:string}];
  "shell/run": [Cwd & { command: string }, { exitCode: number; stdout: string; stderr: string }];
  "terminal/shells": [NoParams, string[]];
  "terminal/list": [NoParams, TerminalSessionInfo[]];
  "terminal/create": [Cwd & { shell?: string; title?: string; owner?: string; cols?: number; rows?: number }, TerminalSessionInfo];
  "terminal/read": [ById & { offset?: number }, { id: string; offset: number; data: string; reset: boolean; running: boolean; title: string; cols: number; rows: number }];
  "terminal/write": [ById & { data: string }, Ok];
  "terminal/resize": [ById & { cols?: number; rows?: number }, Ok];
  "terminal/rename": [ById & { title: string }, Ok];
  "terminal/close": [ById, Ok];

  "agents/instructionsList": [Cwd, [string, string, boolean][]];
  "agents/instructionsRead": [Cwd & { file: string }, { file: string; content: string }];
  "agents/instructionsWrite": [Cwd & { file: string; content?: string }, Ok];
  "providers/list": [NoParams, ProviderSnapshot];
  "providers/save": [ProviderRequest & { revision: number }, ProviderSnapshot];
  "providers/delete": [ById & { revision: number }, ProviderSnapshot];
  "providers/discover": [ProviderRequest, { models: ProviderModel[] }];
  "providers/test": [ProviderRequest & { model: string }, ProviderTest];
  "channels/list": [NoParams, ModelChannel[]];
  "channels/save": [SaveChannelParams, ModelChannel];
  "channels/delete": [ById, Ok];
  "channels/test": [ById, ChannelTestResult];

  "remote/list": [NoParams, RemoteHost[]];
  "remote/save": [SaveHost, RemoteHost];
  "remote/delete": [ById, Ok];
  "remote/probe": [ById, Ok & { hasDsh: boolean; fingerprint: string | null; detail: string }];
  "remote/computers": [NoParams, PairedComputer[]];
  "remote/pairComputer": [
    { link: string; deviceName?: string },
    { computer: PairedComputer; status: RuntimeStatus },
  ];
  "remote/connectComputer": [
    { id: string; deviceName?: string },
    { computer: PairedComputer; status: RuntimeStatus },
  ];
  "remote/accountConnect": [
    { deviceId: string; membershipId: string; deviceName?: string },
    { computer: PairedComputer; status: RuntimeStatus },
  ];
  "remote/disconnectComputer": [NoParams, RuntimeStatus];
  "remote/forgetComputer": [ById, Ok];
  "share/exportReplay": [Session & { ttlDays?: number }, ShareReplayPackage];
  "share/exportCode": [NoParams, ShareCode];
  "share/restorePoint": [{ label?: string }, { path: string }];

  "schedules/list": [NoParams, Task[]];
  "schedules/save": [TaskSave, Task];
  "schedules/delete": [{ task: Task }, boolean];
  "schedules/run": [{ task: Task; timeZone?: string }, Task | null];
  "schedules/history": [{ task: Task; before?: string; limit?: number }, TaskHistory];
  "schedules/deleteInactive": [NoParams, { deleted?: number } | unknown];

  // Untyped Host replies pass through as JSON; the bridge does not wrap them in Ok.
  "mcp/list": [NoParams, McpList];
  "mcp/status": [NoParams, McpStatus[] | null];
  "mcp/save": [{ draft: McpDraft; revision: string; id?: string }, JsonValue];
  "mcp/delete": [McpMutation, JsonValue];
  "mcp/toggle": [McpMutation & { enabled: boolean }, JsonValue];
  "mcp/restart": [{ name: string }, JsonValue];
  "mcp/probe": [{ name: string }, JsonValue];
  "mcp/scanImports": [NoParams, McpSource[]];
  "mcp/importDetected": [{ picks: Pick<McpImport, "id" | "digest">[] }, McpImportResult[]];

  "plugins/list": [{ background?: boolean }, PluginRow[]];
  "plugins/bundles": [{ background?: boolean }, Bundle[]];
  "plugins/market": [NoParams, Bundle[]];
  "plugins/checkUpdate": [Pick<PluginUpdate, "name" | "current">, PluginUpdate | null];
  "plugins/release": [PluginUpdate, string];
  "plugins/update": [PluginUpdate & { requestId: string }, PluginResult];
  "plugins/toggle": [ById & { enabled: boolean }, PluginResult];
  "plugins/toggleBundle": [{ name: string; enabled: boolean }, PluginResult];
  "plugins/inspect": [PluginSpec, JsonValue];
  "plugins/install": [PluginInstall, PluginResult];
  "plugins/installProgress": [NoParams, { spec: string; running: boolean; line: string; error?: string | null }];
  "plugins/waitForInstall": [{ requestId: string }, PluginResult | null];
  "plugins/cancelInstall": [{ requestId: string }, JsonValue];
  "plugins/remove": [{ name: string }, PluginResult];
  "plugins/registries": [NoParams, JsonValue];

  "migrate/preview": [NoParams, MigrationPreview[]];
  "migrate/run": [{ source: string; dryRun?: boolean }, MigrationResult];
  "usage/recent": [{ since: number }, JsonValue];
  "dsh/rpc": [{ method: string; args?: JsonValue }, JsonValue];
  "dsh/streamOpen": [{ method: string; args: JsonValue }, string];
  "dsh/streamRead": [{ id: string }, { items: JsonValue[] }];
  "dsh/streamClose": [{ id: string }, null];
  "dsh/http": [{ method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; body?: JsonValue }, JsonValue];
}

export type RpcAction = keyof RpcMap;
export type RpcParams<A extends RpcAction> = RpcMap[A][0];
export type RpcResult<A extends RpcAction> = RpcMap[A][1];

export type RpcRequest<A extends RpcAction = RpcAction> = {
  [K in A]: {} extends RpcParams<K>
    ? { action: K; params?: RpcParams<K> }
    : { action: K; params: RpcParams<K> };
}[A];

export type RpcResponse<A extends RpcAction = RpcAction> =
  | { ok: true; value: RpcResult<A> }
  | { ok: false; error: string };

export type SocketRequest<A extends RpcAction = RpcAction> = RpcRequest<A> & { id?: JsonValue };
export type SocketMessage<A extends RpcAction = RpcAction> =
  | { type: "bootstrap"; data: BootstrapSnapshot }
  | ServerEvent
  | ({ type: "response"; id: JsonValue } & RpcResponse<A>);

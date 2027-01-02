// Wire models from Rust serde. An ordinary Option is a required, nullable field.

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export type RuntimePhase = "stopped" | "detecting" | "downloading" | "starting" | "ready" | "safe-mode" | "error";

export type InstallSource = "auto" | "npm" | "npmmirror" | "custom";
export interface DownloadSettings {
  installSource: InstallSource;
  registry?: string;
  nodeMirror?: string;
}
export interface RuntimeInstallation extends Partial<DownloadSettings> {
  version: string;
  previousVersion?: string;
  existing?: boolean;
  component?: "node" | "pnpm" | "dsh";
  source: "pypi" | "node" | "npm" | "npmmirror" | "configured" | "custom" | "bundled";
  transfer?: { bytes: number; total?: number; bytesPerSecond: number };
}

export interface RuntimeStatus {
  phase: RuntimePhase;
  profile: string;
  serverUrl: string;
  serverPort: number;
  dshUrl: string | null;
  dshBin: string | null;
  dshVersion: string | null;
  dshPid: number | null;
  safeMode: boolean;
  connected: boolean;
  lastError: string | null;
  installation?: RuntimeInstallation;
  engineMismatch?: {
    installed: string | null;
    required: string;
    baseline: string;
    explicit: boolean;
  };
  startupLog: string[];
}

export interface DshBinaryInfo {
  path: string;
  source: string;
  version: string | null;
}

export interface DoctorCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
  remediation: string | null;
}

export interface DoctorReport {
  ok: boolean;
  platform: string;
  arch: string;
  dshHome: string;
  profile: string;
  checks: DoctorCheck[];
}

export type SessionStateKind = "idle" | "running" | "waiting-approval" | "waiting-question" | "error";

export interface SessionSummary {
  id: string;
  projectionValues?: Record<string, unknown>;
  title: string;
  cwd: string | null;
  workspaceId: string | null;
  folderId: string | null;
  parentSessionId: string | null;
  backend: string;
  model: string | null;
  effort: string | null;
  permission: string;
  preset: string;
  state: SessionStateKind;
  unread: boolean;
  pinned: boolean;
  archived: boolean;
  messageCount: number;
  updatedAt: number;
  createdAt: number;
  preview: string;
  heldByPid: number | null;
}

export interface WorkspaceRecord {
  environmentId?: string | null;
  directories?: string[];
  id: string;
  name: string;
  path: string;
  execHostId: string | null;
  gitBranch: string | null;
  order: number;
}

export interface SessionFolder {
  id: string;
  name: string;
  icon: string;
  sessionIds: string[];
}

export type MessageRole = "system" | "developer" | "user" | "assistant" | "tool";

export interface DiffLine {
  kind: string;
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface DiffFileView {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  lines: DiffLine[];
}

export interface ToolCallView {
  callId: string;
  callSeq: number | null;
  resultSeq: number | null;
  failureCode: string | null;
  failureName: string | null;
  failureReason: string | null;
  resultMeta: JsonValue;
  name: string;
  status: string;
  summary: string;
  argsPreview: string;
  outputPreview: string;
  durationMs: number | null;
  diff: DiffFileView[];
  cardKind: string;
  metadata: JsonValue;
}

export interface AttachmentRef {
  id: string;
  width?: number;
  height?: number;
  name: string;
  mediaType: string;
  path: string | null;
  sizeBytes: number;
}

export interface MessageFeedback {
  messageId: string;
  rating: "positive" | "negative";
  version: string;
}

export interface TranscriptItem {
  id: string;
  feedbackMessageId: string | null;
  requestId: string | null;
  forkAtSeq: number | null;
  interrupted: boolean;
  isFinalAnswer: boolean;
  seq: number;
  turn: number;
  role: MessageRole;
  text: string;
  reasoning: string | null;
  reasoningTranslated: string | null;
  streaming: boolean;
  tools: ToolCallView[];
  attachments: AttachmentRef[];
  dshUiBlocks: JsonValue[];
  dshAppBlocks: string[];
  timestamp: number;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number | null;
  cacheReadTokens: number;
  durationMs: number;
  feedback: MessageFeedback | null;
  versionIndex: number;
  versionCount: number;
}

export interface ContextBreakdown {
  systemTokens: number;
  promptTokens: number;
  assistantTokens: number;
  thinkingTokens: number;
  toolTokens: number;
  totalTokens: number;
  maxTokens: number;
  percent: number;
}

export interface SessionStats {
  turns: number;
  steps: number;
  llmMs: number;
  toolMs: number;
  ttftMs: number;
  ttftSteps: number;
  decodeMs: number;
  decodeTokens: number;
}

export interface SessionMetrics {
  sessionStats?: SessionStats;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheHitRate: number;
  requestCacheHitRate: number;
  tpsCurrent: number;
  tpsAvg: number;
  tpsP95: number;
  tpsSamples: number[];
  costUsd: number | null;
  costCny: number | null;
  subagentCostUsd: number | null;
  subagentCostCny: number | null;
  turnCount: number;
}

export interface TrajectoryStep {
  id: string;
  turn: number;
  kind: string;
  label: string;
  tool: string | null;
  status: string;
  durationMs: number;
  tokens: number;
  error: string | null;
  startedAt: number;
}

export interface TrajectoryHotspot {
  key: string;
  kind: string;
  count: number;
  totalMs: number;
  totalTokens: number;
  errorCount: number;
}

export interface TrajectoryState {
  steps: TrajectoryStep[];
  hotspots: TrajectoryHotspot[];
}

export interface TimelineTask {
  id: string;
  title: string;
  status: string;
  priority: number | null;
  note: string;
  parentId: string | null;
  updatedAt: number;
}

export interface TimelineState {
  activePlanId: string | null;
  planTitle: string;
  paused: boolean;
  progressPercent: number;
  tasks: TimelineTask[];
  reports: string[];
}

export interface GoalState {
  id: string | null;
  revision: number | null;
  active: boolean;
  paused: boolean;
  objective: string;
  phase: string;
  updatedAt: number;
}

export interface TodoItem {
  id: string;
  title: string;
  status: string;
}

export interface ApprovalRequest {
  eventId: string;
  clientId: string;
  sessionId: string;
  toolName: string;
  callId: string | null;
  reason: string;
  diffPreview: DiffLine[];
  createdAt: number;
}

export interface QuestionOption {
  label: string;
  description: string | null;
}

export interface UserQuestionItem {
  id: string;
  header: string;
  question: string;
  purpose?: string | null;
  link?: string | null;
  secret?: boolean;
  hideCustomInput?: boolean;
  defaultSelected?: string[];
  intent?: { kind: string; approve?: string; approveAlso?: string[]; decline?: string } | null;
  detail?: string | null;
  multiSelect: boolean;
  options: QuestionOption[];
}

export interface UserQuestionRequest {
  eventId: string;
  clientId: string;
  sessionId: string;
  intent: string;
  planMarkdown: string | null;
  questions: UserQuestionItem[];
  createdAt: number;
}

export interface QueuedMessage {
  id: string;
  requestId: string;
  inboxId: string | null;
  slot: string | null;
  failed: boolean;
  failureSeq: number | null;
  attachments: JsonValue[];
  sourceKind: string;
  text: string;
  mode: string;
  createdAt: number;
}

export interface SubagentNode {
  id: string;
  parentId: string | null;
  mode: string;
  name: string | null;
  elapsedMs: number | null;
  createdAt: number | null;
  role: string;
  model: string;
  status: string;
  summary: string;
  tokens: number;
  updatedAt: number;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  status: string;
  writeScope: string[];
}

export interface TeamTask {
  id: string;
  description?: string | null;
  ready?: boolean | null;
  title: string;
  assignee: string | null;
  status: string;
  dependsOn: string[];
  conflictWarning: string | null;
}

export interface TeamMessage {
  id: string;
  from: string;
  to: string;
  content: string;
  timestamp: number;
}

export interface TeamState {
  failure?: string | null;
  lastUsed?: boolean | null;
  enabled: boolean;
  members: TeamMember[];
  tasks: TeamTask[];
  messages: TeamMessage[];
}

export interface BackgroundJob {
  description?: string | null;
  id: string;
  kind: string;
  progress: string | null;
  detail: string | null;
  outputBytes: number;
  sessionId: string;
  command: string;
  status: string;
  exitCode: number | null;
  startedAt: number;
  durationMs: number;
  outputTail: string;
}

export interface ArtifactItem {
  id: string;
  endSeq: number | null;
  description: string | null;
  path: string;
  name: string;
  kind: string;
  sizeBytes: number;
  updatedAt: number;
}

export interface TurnTrace {
  turn: number;
  start: number;
  startSeq: number;
  endSeq: number | null;
  endReason: string | null;
  durationMs?: number;
}

export interface TranscriptState {
  sessionId: string;
  title: string;
  cwd: string | null;
  backend: string;
  model: string;
  effort: string;
  permission: string;
  preset: string;
  planMode: boolean;
  running: boolean;
  workingActivity: string;
  cursor: number;
  items: TranscriptItem[];
  turns: TurnTrace[];
  queue: QueuedMessage[];
  context: ContextBreakdown;
  metrics: SessionMetrics;
  trajectory: TrajectoryState;
  timeline: TimelineState;
  goal: GoalState;
  todos: TodoItem[];
  approvals: ApprovalRequest[];
  questions: UserQuestionRequest[];
  subagents: SubagentNode[];
  team: TeamState;
  jobs: BackgroundJob[];
  jobsError?: string | null;
  artifacts: ArtifactItem[];
  changes: DiffFileView[];
  turnError?: string;
}

export interface SessionTreeNode {
  id: string;
  parentId: string | null;
  title: string;
  branchTurn: number | null;
  messageCount: number;
  active: boolean;
  updatedAt: number;
}

export type ChannelProtocol = "anthropic-messages" | "openai-chat" | "openai-responses";

export interface ModelChannel {
  id: string;
  name: string;
  protocol: ChannelProtocol;
  baseUrl: string;
  apiKeyMasked: string;
  transport: string;
  models: string[];
  slots: Record<string, string>;
  fallbackIds: string[];
  headers: Record<string, string>;
  extraEnv: Record<string, string>;
  enabled: boolean;
}

export interface ChannelTestResult {
  ok: boolean;
  latencyMs: number;
  statusCode: number | null;
  discoveredModels: string[];
  error: string | null;
}

export interface ModelCatalogEntry {
  description?: string;
  billingGroup?: import("@dsh-nsh/extensions").BillingGroup;
  badge?: { text: string | Record<string, string>; tone?: string };
  id: string;
  provider: string;
  label: string;
  contextWindow: number;
  maxOutput: number;
  supportsReasoning: boolean;
  supportsVision: boolean;
  efforts: string[];
}

export interface PairedComputer {
  id: string;
  name: string;
  publicKey: string;
  addresses: string[];
  platform: string;
  relayUrl?: string | null;
  lastConnectedAt: number;
  connected?: boolean;
}

export interface RemoteHost {
  id: string;
  name: string;
  kind: string;
  address: string;
  port: number;
  username: string | null;
  fingerprint: string | null;
  relayUrl: string | null;
  hasDsh: boolean;
  connected: boolean;
  latencyMs: number | null;
}

export interface ScheduleRecord {
  id: string;
  name: string;
  expression: string;
  timezone: string;
  prompt: string;
  cwd: string;
  permission: string;
  enabled: boolean;
  lastRunAt: number | null;
  lastStatus: string | null;
  history: ScheduleRun[];
}

export interface ScheduleRun {
  id: string;
  startedAt: number;
  finishedAt: number;
  status: string;
  summary: string;
}

export interface SkillEntry {
  name: string;
  description: string;
  path: string | null;
  whenToUse?: string | null;
  modelInvocable: boolean;
}

export interface HostCommandEntry {
  name: string;
  description: string;
  definitionId?: string | null;
  inputHint?: string | null;
  acceptsAttachments?: boolean;
}

export interface McpServerEntry {
  name: string;
  transport: string;
  commandOrUrl: string;
  args: string[];
  enabled: boolean;
  status: string;
  tools: string[];
  source: string;
}

export interface PluginEntry {
  id: string;
  name: string;
  version: string;
  group: string;
  enabled: boolean;
  description: string;
  capabilities: string[];
}

export interface TerminalSessionInfo {
  id: string;
  title: string;
  shell: string;
  cwd: string;
  owner: string;
  running: boolean;
  cols: number;
  rows: number;
  buffer: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  sizeBytes: number;
}

export interface ReviewFile {
  path: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
  added: number;
  removed: number;
  patch: string;
  binary: boolean;
  truncated: boolean;
}
export interface ReviewSnapshot {
  isRepo?: boolean;
  root: string;
  branch: string;
  fingerprint: string;
  files: ReviewFile[];
}

export interface GitStatusInfo {
  isRepo: boolean;
  branch: string;
  headShort: string;
  dirtyCount: number;
  worktrees: string[];
  changedFiles: DiffFileView[];
  pullRequest: PullRequestInfo | null;
}

export interface PullRequestInfo {
  number: number;
  title: string;
  state: string;
  url: string;
  checksPassed: number;
  checksFailed: number;
  checksPending: number;
  reviewDecision: string;
}

export interface MigrationPreview {
  source: string;
  sourceDir: string;
  sessionsFound: number;
  sessionTitles: string[];
}

export interface MigrationResult {
  source: string;
  dryRun: boolean;
  imported: number;
  skipped: number;
  targetDir: string;
}

export interface StatusBarConfig {
  compact: boolean;
  model: boolean;
  thinking: boolean;
  tps: boolean;
  mode: boolean;
  contextUsage: boolean;
  cache: boolean;
  cacheScope: string;
  tokens: boolean;
  cost: boolean;
  goal: boolean;
  jobs: boolean;
  gitBranch: boolean;
  cwd: boolean;
  sessionTitle: boolean;
  sessionId: boolean;
  contextBar: boolean;
  activity: boolean;
  trajectory: boolean;
  shortcutHint: boolean;
}

export interface SidePanelConfig {
  splitEnabled: boolean;
  open: boolean;
  ratio: number;
  activePanel: string;
}

export interface AppSettings {
  lang: "en" | "zh-CN";
  colorScheme: "system" | "light" | "dark";
  profile: string;
  serverPort: number;
  defaultModel: string;
  defaultEffort: string;
  defaultPreset: string;
  defaultPermission: string;
  launchpad: boolean;
  onboardingDone: boolean;
  minimal: boolean;
  diffLayout: "auto" | "split" | "unified";
  scrollGutter: string;
  smoothStreaming: boolean;
  thinkingFold: boolean;
  transcriptView: "compact" | "standard" | "detailed" | "verbose";
  fileLinkOpenBehavior?: "auto" | "inline_preview" | "external_app";
  collapseTiming: "completion" | "next-input";
  foldedReplies: "all" | "final";
  cotTranslation: boolean;
  turnUsageRow: boolean;
  foldTerminalCommand: boolean;
  jobGroupFold: boolean;
  mermaidDiagrams: boolean;
  mathRendering: string;
  visualReplies: boolean;
  hardwareEnterSends: boolean;
  generationDelivery?: "queue" | "steer";
  chatTextSize: string;
  recapOnOpen: boolean;
  vimMode: boolean;
  notificationsEnabled: boolean;
  notificationPreferences?: Record<string, boolean>;
  safeMode: boolean;
  autoStartDsh: boolean;
  mediaDailyBudgetUsd: number;
  personalInstructions: string;
  sidePanel: SidePanelConfig;
  statusBar: StatusBarConfig;
  shortcuts: Record<string, string>;
}

// serde renames enum variants, not the fields inside them (terminal_id).
export type ServerEvent =
  | { type: "runtime-changed"; status: RuntimeStatus }
  | { type: "session-updated"; session: SessionSummary }
  | { type: "transcript-updated"; transcript: TranscriptState }
  | { type: "approval-requested"; request: ApprovalRequest }
  | { type: "question-requested"; request: UserQuestionRequest }
  | { type: "terminal-output"; terminal_id: string; chunk: string }
  | { type: "job-updated"; job: BackgroundJob }
  | { type: "install-progress"; stage: string; percent: number; message: string }
  | { type: "notice"; level: string; title: string; detail: string };

export interface ShareReplayPackage {
  format: string;
  id: string;
  title: string;
  createdAt: number;
  ttlDays: number;
  checksumSha256: string;
  transcript: TranscriptState;
}

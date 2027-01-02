use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum RuntimePhase {
    Stopped,
    Detecting,
    Downloading,
    Starting,
    Ready,
    SafeMode,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    pub phase: RuntimePhase,
    pub profile: String,
    pub server_url: String,
    pub server_port: u16,
    pub dsh_url: Option<String>,
    pub dsh_bin: Option<String>,
    pub dsh_version: Option<String>,
    pub dsh_pid: Option<u32>,
    pub safe_mode: bool,
    pub connected: bool,
    pub last_error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine_mismatch: Option<EngineMismatch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installation: Option<RuntimeInstallation>,
    pub startup_log: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInstallation {
    pub version: String,
    pub source: String,
    #[serde(default)]
    pub install_source: crate::environment::InstallSource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous_version: Option<String>,
    #[serde(default)]
    pub existing: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub component: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub registry: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub node_mirror: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer: Option<DownloadTransfer>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTransfer {
    pub bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<u64>,
    pub bytes_per_second: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineMismatch {
    pub installed: Option<String>,
    pub required: String,
    pub baseline: String,
    pub explicit: bool,
}

impl std::fmt::Display for EngineMismatch {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let version = self.installed.as_deref().unwrap_or("unknown");
        let source = if self.explicit {
            "DSH_BIN"
        } else {
            "local DSH"
        };
        write!(
            f,
            "Detected {source} {version}. Switch to DSH {} (e.g. {}) and retry.",
            self.required, self.baseline
        )
    }
}

impl std::error::Error for EngineMismatch {}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DshBinaryInfo {
    pub path: String,
    pub source: String,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorCheck {
    pub id: String,
    pub label: String,
    pub ok: bool,
    pub detail: String,
    pub remediation: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorReport {
    pub ok: bool,
    pub platform: String,
    pub arch: String,
    pub dsh_home: String,
    pub profile: String,
    pub checks: Vec<DoctorCheck>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum SessionStateKind {
    Idle,
    Running,
    WaitingApproval,
    WaitingQuestion,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub projection_values: Value,
    pub title: String,
    pub cwd: Option<String>,
    pub workspace_id: Option<String>,
    pub folder_id: Option<String>,
    pub parent_session_id: Option<String>,
    pub backend: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub permission: String,
    pub preset: String,
    pub state: SessionStateKind,
    pub unread: bool,
    pub pinned: bool,
    pub archived: bool,
    pub message_count: usize,
    pub updated_at: u64,
    pub created_at: u64,
    pub preview: String,
    pub held_by_pid: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRecord {
    pub environment_id: Option<String>,
    #[serde(default)]
    pub directories: Vec<String>,
    pub id: String,
    pub name: String,
    pub path: String,
    pub exec_host_id: Option<String>,
    pub git_branch: Option<String>,
    pub order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionFolder {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub session_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum MessageRole {
    System,
    Developer,
    User,
    Assistant,
    Tool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: String,
    pub old_line: Option<usize>,
    pub new_line: Option<usize>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffFileView {
    pub path: String,
    pub status: String,
    pub additions: usize,
    pub deletions: usize,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallView {
    pub call_id: String,
    pub call_seq: Option<u64>,
    pub result_seq: Option<u64>,
    pub failure_code: Option<String>,
    pub failure_name: Option<String>,
    pub failure_reason: Option<String>,
    #[serde(default)]
    pub result_meta: Value,
    pub name: String,
    pub status: String,
    pub summary: String,
    pub args_preview: String,
    pub output_preview: String,
    pub duration_ms: Option<u64>,
    pub diff: Vec<DiffFileView>,
    pub card_kind: String,
    pub metadata: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentRef {
    pub id: String,
    pub name: String,
    pub media_type: String,
    pub path: Option<String>,
    pub size_bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u64>,
    #[serde(skip)]
    pub original_dimensions: Option<(u64, u64)>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FeedbackRating {
    Positive,
    Negative,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageFeedback {
    pub message_id: String,
    pub rating: FeedbackRating,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptItem {
    pub id: String,
    pub feedback_message_id: Option<String>,
    pub request_id: Option<String>,
    pub fork_at_seq: Option<u64>,
    #[serde(default)]
    pub interrupted: bool,
    #[serde(default)]
    pub is_final_answer: bool,
    pub seq: u64,
    pub turn: u32,
    pub role: MessageRole,
    pub text: String,
    pub reasoning: Option<String>,
    pub reasoning_translated: Option<String>,
    pub streaming: bool,
    pub tools: Vec<ToolCallView>,
    pub attachments: Vec<AttachmentRef>,
    pub dsh_ui_blocks: Vec<Value>,
    pub dsh_app_blocks: Vec<String>,
    pub timestamp: u64,
    pub model: Option<String>,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub reasoning_tokens: Option<u64>,
    pub cache_read_tokens: u64,
    pub duration_ms: u64,
    pub feedback: Option<MessageFeedback>,
    pub version_index: usize,
    pub version_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ContextBreakdown {
    pub system_tokens: u64,
    pub prompt_tokens: u64,
    pub assistant_tokens: u64,
    pub thinking_tokens: u64,
    pub tool_tokens: u64,
    pub total_tokens: u64,
    pub max_tokens: u64,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionMetrics {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_hit_rate: f64,
    pub request_cache_hit_rate: f64,
    pub tps_current: f64,
    pub tps_avg: f64,
    pub tps_p95: f64,
    pub tps_samples: Vec<f64>,
    pub cost_usd: Option<f64>,
    pub cost_cny: Option<f64>,
    pub subagent_cost_usd: Option<f64>,
    pub subagent_cost_cny: Option<f64>,
    pub turn_count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_stats: Option<SessionStats>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStats {
    pub turns: u64,
    pub steps: u64,
    pub llm_ms: f64,
    pub tool_ms: f64,
    pub ttft_ms: f64,
    pub ttft_steps: u64,
    pub decode_ms: f64,
    pub decode_tokens: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrajectoryStep {
    pub id: String,
    pub turn: u32,
    pub kind: String,
    pub label: String,
    pub tool: Option<String>,
    pub status: String,
    pub duration_ms: u64,
    pub tokens: u64,
    pub error: Option<String>,
    pub started_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrajectoryHotspot {
    pub key: String,
    pub kind: String,
    pub count: usize,
    pub total_ms: u64,
    pub total_tokens: u64,
    pub error_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TrajectoryState {
    pub steps: Vec<TrajectoryStep>,
    pub hotspots: Vec<TrajectoryHotspot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineTask {
    pub id: String,
    pub title: String,
    pub status: String,
    pub priority: Option<u8>,
    pub note: String,
    pub parent_id: Option<String>,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TimelineState {
    #[serde(skip)]
    pub projection: serde_json::Value,
    pub active_plan_id: Option<String>,
    pub plan_title: String,
    pub paused: bool,
    pub progress_percent: u8,
    pub tasks: Vec<TimelineTask>,
    pub reports: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GoalState {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub revision: Option<u64>,
    pub active: bool,
    pub paused: bool,
    pub objective: String,
    pub phase: String,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub id: String,
    pub title: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequest {
    pub event_id: String,
    pub client_id: String,
    pub session_id: String,
    pub tool_name: String,
    pub call_id: Option<String>,
    pub reason: String,
    pub diff_preview: Vec<DiffLine>,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuestionOption {
    pub label: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserQuestionItem {
    pub id: String,
    #[serde(default)]
    pub header: String,
    pub question: String,
    pub purpose: Option<String>,
    pub link: Option<String>,
    #[serde(default)]
    pub secret: bool,
    #[serde(default)]
    pub hide_custom_input: bool,
    #[serde(default)]
    pub default_selected: Vec<String>,
    pub detail: Option<String>,
    pub intent: Option<Value>,
    #[serde(default)]
    pub multi_select: bool,
    #[serde(default)]
    pub options: Vec<QuestionOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserQuestionRequest {
    pub event_id: String,
    pub client_id: String,
    pub session_id: String,
    pub intent: String,
    pub plan_markdown: Option<String>,
    pub questions: Vec<UserQuestionItem>,
    pub created_at: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct QueuedMessage {
    pub id: String,
    pub request_id: String,
    pub inbox_id: Option<String>,
    pub slot: Option<String>,
    pub failed: bool,
    pub failure_seq: Option<u64>,
    pub attachments: Vec<Value>,
    pub source_kind: String,
    pub text: String,
    pub mode: String,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentNode {
    pub id: String,
    pub parent_id: Option<String>,
    #[serde(default)]
    pub mode: String,
    pub name: Option<String>,
    pub elapsed_ms: Option<u64>,
    pub created_at: Option<u64>,
    pub role: String,
    pub model: String,
    pub status: String,
    pub summary: String,
    pub tokens: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamMember {
    pub id: String,
    pub name: String,
    pub role: String,
    pub status: String,
    pub write_scope: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamTask {
    pub id: String,
    pub description: Option<String>,
    pub ready: Option<bool>,
    pub title: String,
    pub assignee: Option<String>,
    pub status: String,
    pub depends_on: Vec<String>,
    pub conflict_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamMessage {
    pub id: String,
    pub from: String,
    pub to: String,
    pub content: String,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TeamState {
    pub failure: Option<String>,
    pub last_used: Option<bool>,
    pub enabled: bool,
    pub members: Vec<TeamMember>,
    pub tasks: Vec<TeamTask>,
    pub messages: Vec<TeamMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundJob {
    pub description: Option<String>,
    pub id: String,
    pub kind: String,
    pub progress: Option<String>,
    pub detail: Option<String>,
    pub output_bytes: u64,
    pub session_id: String,
    pub command: String,
    pub status: String,
    pub exit_code: Option<i32>,
    pub started_at: u64,
    pub duration_ms: u64,
    pub output_tail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BtwTurn {
    pub id: String,
    pub question: String,
    pub answer: String,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BtwThread {
    pub id: String,
    pub title: String,
    pub turns: Vec<BtwTurn>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactItem {
    pub id: String,
    pub end_seq: Option<u64>,
    pub description: Option<String>,
    pub path: String,
    pub name: String,
    pub kind: String,
    pub size_bytes: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnTrace {
    pub turn: u32,
    pub start_seq: u64,
    pub start: u64,
    pub end_seq: Option<u64>,
    pub end_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptState {
    pub session_id: String,
    pub title: String,
    pub cwd: Option<String>,
    pub backend: String,
    pub model: String,
    pub effort: String,
    pub permission: String,
    pub preset: String,
    pub plan_mode: bool,
    pub running: bool,
    pub working_activity: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub turn_error: Option<String>,
    pub cursor: u64,
    pub items: Vec<TranscriptItem>,
    #[serde(default)]
    pub turns: Vec<TurnTrace>,
    pub queue: Vec<QueuedMessage>,
    pub context: ContextBreakdown,
    pub metrics: SessionMetrics,
    pub trajectory: TrajectoryState,
    pub timeline: TimelineState,
    pub goal: GoalState,
    pub todos: Vec<TodoItem>,
    pub approvals: Vec<ApprovalRequest>,
    pub questions: Vec<UserQuestionRequest>,
    pub subagents: Vec<SubagentNode>,
    pub team: TeamState,
    pub jobs: Vec<BackgroundJob>,
    #[serde(default)]
    pub jobs_error: Option<String>,
    pub artifacts: Vec<ArtifactItem>,
    pub changes: Vec<DiffFileView>,
    pub btw_threads: Vec<BtwThread>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTreeNode {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub branch_turn: Option<u32>,
    pub message_count: usize,
    pub active: bool,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ChannelProtocol {
    AnthropicMessages,
    OpenaiChat,
    OpenaiResponses,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelChannel {
    pub id: String,
    pub name: String,
    pub protocol: ChannelProtocol,
    pub base_url: String,
    pub api_key_masked: String,
    #[serde(skip_serializing)]
    pub api_key: Option<String>,
    pub transport: String,
    pub models: Vec<String>,
    pub slots: BTreeMap<String, String>,
    pub fallback_ids: Vec<String>,
    pub headers: BTreeMap<String, String>,
    pub extra_env: BTreeMap<String, String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub status_code: Option<u16>,
    pub discovered_models: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelCatalogEntry {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub billing_group: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub badge: Option<serde_json::Value>,
    pub id: String,
    pub provider: String,
    pub label: String,
    pub context_window: u64,
    pub max_output: u64,
    pub supports_reasoning: bool,
    pub supports_vision: bool,
    pub efforts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedComputer {
    pub id: String,
    pub name: String,
    pub public_key: String,
    pub addresses: Vec<String>,
    pub platform: String,
    #[serde(default)]
    pub relay_url: Option<String>,
    #[serde(default)]
    pub last_connected_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteHost {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub address: String,
    pub port: u16,
    pub username: Option<String>,
    pub fingerprint: Option<String>,
    pub relay_url: Option<String>,
    pub has_dsh: bool,
    pub connected: bool,
    pub latency_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleRecord {
    pub id: String,
    pub name: String,
    pub expression: String,
    pub timezone: String,
    pub prompt: String,
    pub cwd: String,
    pub permission: String,
    pub enabled: bool,
    pub last_run_at: Option<u64>,
    pub last_status: Option<String>,
    pub history: Vec<ScheduleRun>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleRun {
    pub id: String,
    pub started_at: u64,
    pub finished_at: u64,
    pub status: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillEntry {
    pub name: String,
    pub description: String,
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when_to_use: Option<String>,
    pub model_invocable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostCommandEntry {
    pub name: String,
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub definition_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_hint: Option<String>,
    #[serde(default)]
    pub accepts_attachments: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerEntry {
    pub name: String,
    pub transport: String,
    pub command_or_url: String,
    pub args: Vec<String>,
    pub enabled: bool,
    pub status: String,
    pub tools: Vec<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginEntry {
    pub id: String,
    pub name: String,
    pub version: String,
    pub group: String,
    pub enabled: bool,
    pub description: String,
    pub capabilities: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSessionInfo {
    pub id: String,
    pub title: String,
    pub shell: String,
    pub cwd: String,
    pub owner: String,
    pub running: bool,
    pub cols: u16,
    pub rows: u16,
    pub buffer: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusInfo {
    pub is_repo: bool,
    pub branch: String,
    pub head_short: String,
    pub dirty_count: usize,
    pub worktrees: Vec<String>,
    pub changed_files: Vec<DiffFileView>,
    pub pull_request: Option<PullRequestInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestInfo {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub url: String,
    pub checks_passed: usize,
    pub checks_failed: usize,
    pub checks_pending: usize,
    pub review_decision: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationPreview {
    pub source: String,
    pub source_dir: String,
    pub sessions_found: usize,
    pub session_titles: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationResult {
    pub source: String,
    pub dry_run: bool,
    pub imported: usize,
    pub skipped: usize,
    pub target_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusBarConfig {
    pub compact: bool,
    pub model: bool,
    pub thinking: bool,
    pub tps: bool,
    pub mode: bool,
    pub context_usage: bool,
    pub cache: bool,
    pub cache_scope: String,
    pub tokens: bool,
    pub cost: bool,
    pub goal: bool,
    pub jobs: bool,
    pub git_branch: bool,
    pub cwd: bool,
    pub session_title: bool,
    pub session_id: bool,
    pub context_bar: bool,
    pub activity: bool,
    pub trajectory: bool,
    pub shortcut_hint: bool,
}

impl Default for StatusBarConfig {
    fn default() -> Self {
        Self {
            compact: true,
            model: true,
            thinking: true,
            tps: false,
            mode: false,
            context_usage: true,
            cache: true,
            cache_scope: "both".to_owned(),
            tokens: false,
            cost: true,
            goal: true,
            jobs: true,
            git_branch: false,
            cwd: true,
            session_title: false,
            session_id: false,
            context_bar: true,
            activity: false,
            trajectory: false,
            shortcut_hint: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidePanelConfig {
    pub split_enabled: bool,
    pub open: bool,
    pub ratio: f32,
    pub active_panel: String,
}

impl Default for SidePanelConfig {
    fn default() -> Self {
        Self {
            split_enabled: true,
            open: false,
            ratio: 0.32,
            active_panel: "info".to_owned(),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TranscriptView { Compact, #[default] Standard, #[serde(alias = "normal", alias = "expanded")] Detailed, Verbose }

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CollapseTiming { #[default] Completion, NextInput }

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FoldedReplies { #[default] All, Final }

// NSH's terminal host supplies en-US even on a Chinese system. Resolve the
// user's ordered UI languages once, at the same point for every client.
fn preferred_language(locales: impl IntoIterator<Item = impl AsRef<str>>) -> &'static str {
    for locale in locales {
        let language = locale.as_ref().split(['-', '_']).next().unwrap_or_default();
        if language.eq_ignore_ascii_case("zh") { return "zh-CN"; }
        if language.eq_ignore_ascii_case("en") { return "en"; }
    }
    "en"
}

fn system_language() -> String {
    preferred_language(sys_locale::get_locales()).to_owned()
}

#[cfg(test)]
#[test]
fn first_supported_ui_language_wins() {
    assert_eq!(preferred_language(["zh-Hans-CN", "en-US"]), "zh-CN");
    assert_eq!(preferred_language(["ja", "ZH_TW", "en"]), "zh-CN");
    assert_eq!(preferred_language(["en-GB", "zh-CN"]), "en");
    assert_eq!(preferred_language(["de-DE"]), "en");
}

#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FileLinkOpenBehavior {
    #[default]
    Auto,
    InlinePreview,
    ExternalApp,
}

#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum GenerationDelivery {
    #[default]
    Steer,
    Queue,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "system_language")]
    pub lang: String,
    pub color_scheme: String,
    pub profile: String,
    pub server_port: u16,
    pub default_model: String,
    pub default_effort: String,
    pub default_preset: String,
    pub default_permission: String,
    pub launchpad: bool,
    pub onboarding_done: bool,
    pub minimal: bool,
    pub diff_layout: String,
    pub scroll_gutter: String,
    pub smooth_streaming: bool,
    pub thinking_fold: bool,
    #[serde(default)]
    pub transcript_view: TranscriptView,
    #[serde(default)]
    pub collapse_timing: CollapseTiming,
    #[serde(default)]
    pub folded_replies: FoldedReplies,
    pub cot_translation: bool,
    pub turn_usage_row: bool,
    pub fold_terminal_command: bool,
    pub job_group_fold: bool,
    pub mermaid_diagrams: bool,
    pub math_rendering: String,
    pub visual_replies: bool,
    #[serde(default)]
    pub file_link_open_behavior: FileLinkOpenBehavior,
    pub hardware_enter_sends: bool,
    #[serde(default)]
    pub generation_delivery: GenerationDelivery,
    pub chat_text_size: String,
    pub recap_on_open: bool,
    pub vim_mode: bool,
    pub notifications_enabled: bool,
    #[serde(default)]
    pub notification_preferences: BTreeMap<String, bool>,
    pub safe_mode: bool,
    pub auto_start_dsh: bool,
    pub voice_provider: String,
    pub tts_enabled: bool,
    pub media_daily_budget_usd: f64,
    pub personal_instructions: String,
    pub side_panel: SidePanelConfig,
    pub status_bar: StatusBarConfig,
    pub shortcuts: BTreeMap<String, String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        let mut shortcuts = BTreeMap::new();
        shortcuts.insert("search".to_owned(), "mod+k".to_owned());
        shortcuts.insert("newChat".to_owned(), "mod+n".to_owned());
        shortcuts.insert("settings".to_owned(), "mod+,".to_owned());
        shortcuts.insert("sidePanel".to_owned(), "ctrl+b".to_owned());
        shortcuts.insert("sidePanelZoom".to_owned(), "alt+z".to_owned());
        shortcuts.insert("transcript".to_owned(), "ctrl+o".to_owned());
        shortcuts.insert("trajectory".to_owned(), "ctrl+t".to_owned());
        shortcuts.insert("dashboard".to_owned(), "ctrl+a".to_owned());
        shortcuts.insert("contextPanel".to_owned(), "ctrl+p".to_owned());
        shortcuts.insert("history".to_owned(), "ctrl+r".to_owned());
        shortcuts.insert("editor".to_owned(), "ctrl+g".to_owned());
        shortcuts.insert("expandEditor".to_owned(), "ctrl+shift+e".to_owned());
        shortcuts.insert("todoFold".to_owned(), "ctrl+q".to_owned());
        shortcuts.insert("questionFold".to_owned(), "ctrl+k".to_owned());
        shortcuts.insert("continue".to_owned(), "alt+r".to_owned());
        shortcuts.insert("help".to_owned(), "mod+/".to_owned());

        Self {
            lang: system_language(),
            color_scheme: "system".to_owned(),
            profile: crate::DEFAULT_PROFILE.to_owned(),
            server_port: crate::DEFAULT_PORT,
            default_model: String::new(),
            default_effort: String::new(),
            default_preset: "standard".to_owned(),
            default_permission: "workspace-write".to_owned(),
            launchpad: true,
            onboarding_done: false,
            minimal: false,
            diff_layout: "auto".to_owned(),
            scroll_gutter: "timeline".to_owned(),
            smooth_streaming: true,
            thinking_fold: true,
            transcript_view: Default::default(),
            collapse_timing: Default::default(),
            folded_replies: Default::default(),
            cot_translation: false,
            turn_usage_row: true,
            fold_terminal_command: true,
            job_group_fold: true,
            mermaid_diagrams: true,
            math_rendering: "auto".to_owned(),
            visual_replies: true,
            file_link_open_behavior: Default::default(),
            hardware_enter_sends: true,
            generation_delivery: GenerationDelivery::default(),
            chat_text_size: "normal".to_owned(),
            recap_on_open: true,
            vim_mode: false,
            notifications_enabled: true,
            notification_preferences: BTreeMap::new(),
            safe_mode: false,
            auto_start_dsh: true,
            voice_provider: "deepseek".to_owned(),
            tts_enabled: false,
            media_daily_budget_usd: 5.0,
            personal_instructions: String::new(),
            side_panel: SidePanelConfig::default(),
            status_bar: StatusBarConfig::default(),
            shortcuts,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum ServerEvent {
    RuntimeChanged { status: RuntimeStatus },
    SessionUpdated { session: SessionSummary },
    TranscriptUpdated { transcript: TranscriptState },
    ApprovalRequested { request: ApprovalRequest },
    QuestionRequested { request: UserQuestionRequest },
    TerminalOutput { terminal_id: String, chunk: String },
    JobUpdated { job: BackgroundJob },
    InstallProgress { stage: String, percent: u8, message: String },
    Notice { level: String, title: String, detail: String },
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

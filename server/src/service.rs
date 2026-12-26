use crate::agents::{
    build_handoff_bundle, list_instruction_files, read_instruction_file, run_acp_single_turn,
    scan_backends, write_instruction_file,
};
use crate::channels::{build_agent_env_for_channel, test_channel, validate_channel_url};
use crate::connection::DshConnection;
use crate::migrate::{preview_all_migrations, run_migration};
use crate::remote::{
    build_share_replay,
    gateway_client::{
        ActiveGatewayTunnel, GatewayIdentity, computer_id_from_key, connect_paired_computer,
        parse_pair_link, touch_now,
    },
    probe_ssh_host,
};
use crate::runtime::RuntimeSupervisor;
use crate::store::{OwedSetup, PersistedState, StateStore, mask_secret};
use crate::transcript::{TranscriptReducer, filter_trajectory_steps};
use crate::types::{
    AgentBackendInfo, AppSettings, ChannelProtocol, ModelCatalogEntry, ModelChannel,
    PairedComputer, QueuedMessage, RemoteHost, RuntimeStatus, ServerEvent, SessionFolder,
    SessionStateKind, SessionSummary, SessionTreeNode, SkillEntry, TranscriptState,
    WorkspaceRecord, now_ms,
};
use crate::workspace::{
    TerminalManager, available_shells, git_status_info, list_directory, read_workspace_file,
    run_doctor, run_foreground_shell, search_workspace_files,
};
use anyhow::{Result, anyhow, bail};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::sync::{RwLock, broadcast};

mod account;
mod clipboard_images;
mod children;
mod control;
mod gateway;
mod gateway_runtime;
mod remote_account;
mod catalog;
mod branch;
mod sidechat;
mod subagents;
mod commands;
mod git_review;
mod feedback;
mod config_import;
mod foreign;
mod hosted_share;
mod voice;
mod image_viewer;
mod host;
mod follow;
mod management;
mod markdown;
mod plugin_install;
mod search;
#[cfg(test)]
mod host_tests;

pub struct DshNshService {
    pub dsh_home: PathBuf,
    pub store: StateStore,
    pub runtime: Arc<RuntimeSupervisor>,
    pub terminals: TerminalManager,
    pub auth_token: String,
    state: Mutex<PersistedState>,
    reducers: Mutex<BTreeMap<String, TranscriptReducer>>,
    connection: RwLock<Option<DshConnection>>,
    lifecycle: tokio::sync::Mutex<()>,
    active_host_sessions: Mutex<std::collections::BTreeSet<String>>,
    follow: Mutex<Option<follow::Follow>>,
    subagent_watches: Mutex<BTreeMap<(String, String), Option<follow::Follow>>>,
    side_sessions: Mutex<BTreeMap<String, sidechat::SideSession>>,
    search: search::SearchState,
    catalog: catalog::Cache,
    remote_account: remote_account::RemoteAccountState,
    config_undo: Mutex<Option<config_import::Undo>>,
    account_feed: account::AccountFeed,
    children: children::ChildIndex,
    gateway_process: gateway_runtime::GatewayProcess,
    active_gateway: Mutex<Option<ActiveGatewayTunnel>>,
    plugin_install: Mutex<plugin_install::PluginInstallProgress>,
    events_tx: broadcast::Sender<ServerEvent>,
}

impl DshNshService {
    pub fn new(dsh_home: PathBuf, profile: String, port: u16) -> Result<Self> {
        Self::new_with_client(dsh_home, profile, port, None)
    }

    pub fn new_with_client(
        dsh_home: PathBuf,
        profile: String,
        port: u16,
        client: Option<String>,
    ) -> Result<Self> {
        let store = StateStore::new(&dsh_home);
        let mut persisted = store.load()?;
        persisted.settings.profile = profile.clone();
        persisted.settings.server_port = port;
        let runtime = Arc::new(RuntimeSupervisor::new_for_client(
            dsh_home.clone(),
            profile,
            port,
            client,
        ));
        let (events_tx, _) = broadcast::channel(512);
        let auth_token = uuid::Uuid::new_v4().to_string();

        Ok(Self {
            dsh_home,
            store,
            runtime,
            terminals: TerminalManager::new(),
            auth_token,
            state: Mutex::new(persisted),
            reducers: Mutex::new(BTreeMap::new()),
            connection: RwLock::new(None),
            lifecycle: tokio::sync::Mutex::new(()),
            active_host_sessions: Mutex::default(),
            follow: Mutex::default(),
            subagent_watches: Mutex::default(),
            side_sessions: Mutex::default(),
            search: Default::default(),
            catalog: Default::default(),
            remote_account: Default::default(),
            config_undo: Default::default(),
            account_feed: Default::default(),
            children: Default::default(),
            gateway_process: Default::default(),
            active_gateway: Mutex::new(None),
            plugin_install: Default::default(),
            events_tx,
        })
    }

    pub fn subscribe(&self) -> broadcast::Receiver<ServerEvent> {
        self.events_tx.subscribe()
    }

    pub fn emit(&self, event: ServerEvent) {
        let _ = self.events_tx.send(event);
    }

    pub fn runtime_status(&self) -> RuntimeStatus {
        if self.active_gateway.lock().unwrap().as_ref().is_some_and(|t| t.session.is_closed()) {
            self.runtime.set_connected(false);
        }
        self.runtime.status()
    }

    pub fn settings(&self) -> AppSettings {
        self.state.lock().unwrap().settings.clone()
    }

    pub fn channels(&self) -> Vec<ModelChannel> {
        self.state.lock().unwrap().channels.clone()
    }

    pub fn find_channel(&self, id: &str) -> Option<ModelChannel> {
        self.state
            .lock()
            .unwrap()
            .channels
            .iter()
            .find(|c| c.id == id)
            .cloned()
    }

    pub async fn ensure_dsh_connected(&self, safe_mode: bool) -> Result<RuntimeStatus> {
        let _guard = self.lifecycle.lock().await;
        let before = self.runtime.status();
        if !before.connected || before.safe_mode != safe_mode {
            let _ = self.send_grant(json!({"id":null,"target":null})).await;
        }
        let tx = self.events_tx.clone();
        let launched = self
            .runtime
            .ensure_started(safe_mode, move |stage, percent, msg| {
                let _ = tx.send(ServerEvent::InstallProgress {
                    stage: stage.to_owned(),
                    percent,
                    message: msg.to_owned(),
                });
            })
            .await?;

        let mut current = self.connection.write().await;
        if current.as_ref().is_none_or(|conn| conn.base_url != launched.base_url || conn.launch_token != launched.launch_token) {
            if before.connected && before.safe_mode == safe_mode {
                self.send_grant(json!({"id":null,"target":null})).await?;
            }
            self.active_gateway.lock().unwrap().take();
            *current = None;
            self.children.clear();
            self.account_feed.clear();
            self.reset_session_watches();
            self.active_host_sessions.lock().unwrap().clear();
            let conn = DshConnection::connect(&launched.base_url, &launched.launch_token, true)
                .await.inspect_err(|_| self.runtime.record_startup_failure())?;
            // A cookie alone does not prove the Gateway accepts it. Read the
            // initial inventory on the launch worker, before publishing readiness.
            self.sync_host_sessions(&conn).await.inspect_err(|_| self.runtime.record_startup_failure())?;
            self.catalog.refresh(conn.clone());
            *current = Some(conn);
        }
        self.runtime.set_connected(true);
        let st = self.runtime.status();
        self.emit(ServerEvent::RuntimeChanged { status: st.clone() });
        Ok(st)
    }

    pub async fn stop_dsh(&self) -> Result<RuntimeStatus> {
        let _guard = self.lifecycle.lock().await;
        self.active_gateway.lock().unwrap().take();
        *self.connection.write().await = None;
        self.catalog.clear();
        self.children.clear();
        self.account_feed.clear();
        self.reset_session_watches();
        self.active_host_sessions.lock().unwrap().clear();
        let _ = self.send_grant(json!({"id":null,"target":null})).await;
        self.runtime.stop()?;
        let st = self.runtime.status();
        self.emit(ServerEvent::RuntimeChanged { status: st.clone() });
        Ok(st)
    }

    pub fn bootstrap_snapshot(&self) -> Value {
        let catalog = self.catalog.snapshot();
        let st = self.state.lock().unwrap();
        let runtime = self.runtime_status();
        let backends = scan_backends(
            &st.custom_backends,
            &st.backend_path_overrides,
            &self.dsh_home,
        );
        let default_cwd = st
            .workspaces
            .first()
            .map(|w| w.path.clone())
            .unwrap_or_else(|| ".".to_owned());
        let git = git_status_info(Path::new(&default_cwd));
        json!({
            "version": crate::VERSION,
            "skipLaunchpad": std::env::var("DSH_TUI_NO_LAUNCHPAD").is_ok_and(|v| v == "1"),
            "runtime": runtime,
            "settings": st.settings,
            "workspaces": st.workspaces,
            "folders": st.folders,
            "sessions": st.local_sessions,
            "backends": backends,
            "channels": st.channels,
            "agentChannelRoutes": st.agent_channel_routes,
            "models": catalog["models"],
            "remoteHosts": st.remote_hosts,
            "pairedComputers": self.paired_computers_json(&st.paired_computers),
            "terminals": self.terminals.list(),
            "shells": available_shells(),
            "git": git,
            "skills": catalog["skills"],
            "commands": catalog["commands"],
            "presets": catalog["presets"],
            "permissions": default_permissions(),
        })
    }

    pub async fn dispatch(&self, action: &str, params: Value) -> Result<Value> {
        match action {
            "bootstrap" => Ok(self.bootstrap_snapshot()),
            "catalog/read" => self.read_catalog(params).await,
            "markdown/export" => markdown::export(self.store.root(), serde_json::from_value(params)?),
            "runtime/status" => Ok(serde_json::to_value(self.runtime_status())?),
            "runtime/ensure" => {
                let safe = params.get("safeMode").and_then(Value::as_bool).unwrap_or(false);
                let st = self.ensure_dsh_connected(safe).await?;
                Ok(serde_json::to_value(st)?)
            }
            "runtime/stop" => Ok(serde_json::to_value(self.stop_dsh().await?)?),
            "runtime/doctor" => {
                let report = run_doctor(&self.dsh_home, self.runtime.profile());
                Ok(serde_json::to_value(report)?)
            }
            "runtime/diagnosticsExport" => {
                let report = run_doctor(&self.dsh_home, self.runtime.profile());
                let share = self.store.export_redacted_share_code()?;
                Ok(json!({
                    "exportedAt": now_ms(),
                    "doctor": report,
                    "runtime": self.runtime.status(),
                    "config": share
                }))
            }

            "settings/get" => Ok(serde_json::to_value(self.settings())?),
            "settings/update" => {
                let mut st = self.state.lock().unwrap();
                let mut current = serde_json::to_value(&st.settings)?;
                merge_json(&mut current, &params);
                st.settings = serde_json::from_value(current)?;
                self.store.save(&st)?;
                Ok(serde_json::to_value(&st.settings)?)
            }
            "settings/reload" => {
                let reloaded = self.store.load()?;
                let settings = reloaded.settings.clone();
                *self.state.lock().unwrap() = reloaded;
                Ok(serde_json::to_value(settings)?)
            }

            "sessions/list" => self.list_sessions(params).await,
            "sessions/cached" => Ok(serde_json::to_value(&self.state.lock().unwrap().local_sessions)?),
            "sessions/create" => self.create_session(params).await,
            "sessions/requestId" => Ok(json!(uuid::Uuid::new_v4().to_string())),
            "clipboard/image" => clipboard_images::read_local().await,
            "clipboard/droppedImage" => clipboard_images::dropped_image(params).await,
            "sessions/uploadImage" => self.upload_prompt_image(params).await,
            "clipboard/convertBitmap" => clipboard_images::convert_bitmap(&params),
            "sessions/uploadFile" => self.upload_document(params).await,
            "sessions/attachment" => self.session_image(params).await,
            "sessions/get" => self.load_session(&require_str(&params, "sessionId")?).await,
            "sessions/prompt" => self.prompt_session(params).await,
            "sessions/cancel" => self.cancel_session(params).await,
            "sessions/rename" => self.rename_session(params).await,
            "sessions/pin" => self.toggle_session_flag(params, "pin"),
            "sessions/archive" | "sessions/delete" | "sessions/searchArchive" => self.session_archive(action, params).await,
            "sessions/search" | "sessions/searchPoll" | "sessions/searchCancel" => self.session_search(action, params).await,
            "sessions/fork" => self.fork_session(params).await,
            "sessions/rewind" => self.branch_session(params, true).await,
            "sessions/tree" => self.session_tree(params),
            "sessions/export" => self.export_session(params),
            "sessions/copyReply" => self.copy_reply(params),
            "sessions/recap" => self.recap_session(params),
            "sessions/clear" => self.clear_session(params),
            "sessions/compact" => self.compact_session(params).await,
            "sessions/executeCommand" => self.execute_host_command(params).await,
            "sessions/selectModel" => self.select_model(params).await,
            "sessions/setPermission" => self.set_permission(params).await,
            "sessions/setPreset" => self.set_preset(params).await,
            "sessions/setPlanMode" => self.set_plan_mode(params).await,
            "sessions/updateQueue" => self.update_host_queue(params).await,
            "clipboard/viewImage" => self.image_viewer_action(action, params).await,
            a if a.starts_with("foreign/") => self.foreign_action(a, params).await,
            a if a.starts_with("share/config") => self.config_import_action(a, params).await,
            a if a.starts_with("share/hosted") => self.hosted_share_action(a, params).await,
            a if a.starts_with("voice/") => self.voice_action(a, params).await,
            "sessions/recordFeedback" => self.record_feedback(params).await,
            "sessions/feedback" => self.message_feedback(params).await,
            "sessions/saveDraft" => self.save_draft(params),

            "approvals/respond" => self.respond_approval(params).await,
            "questions/respond" => self.respond_question(params).await,
            "goal/set" | "todos/set" | "timeline/edit" | "team/update" => self.control(action, params).await,
            "trajectory/query" => self.query_trajectory(params),
            "subagents/get" | "subagents/prompt" | "subagents/close" | "subagents/selectModel" => {
                self.subagent_action(action, &params).await
            }
            "btw/ask" => self.management(action, params).await,
            "btw/status" => self.sidechat_status().await,
            "btw/install" => self.install_sidechat().await,
            "btw/close" => self.close_side_question(&params),
            "jobs/list" => self.list_jobs(params),
            "jobs/kill" => self.kill_job(params).await,

            "workspaces/list" => Ok(serde_json::to_value(&self.state.lock().unwrap().workspaces)?),
            "workspaces/create" => self.create_workspace(params),
            "workspaces/delete" => self.delete_workspace(params),
            "folders/create" => self.create_folder(params),
            "folders/assign" => self.assign_folder(params),
            "folders/delete" => self.delete_folder(params),

            "files/list" => {
                let cwd = self.resolve_cwd(&params);
                let rel = params.get("path").and_then(Value::as_str).unwrap_or("");
                let entries = if params["includeIgnored"] == true {
                    crate::workspace::list_directory_with_options(&cwd, rel, true)?
                } else {
                    list_directory(&cwd, rel)?
                };
                Ok(serde_json::to_value(entries)?)
            }
            "files/image" => {
                let cwd = self.resolve_cwd(&params);
                let path = require_str(&params, "path")?;
                if self.active_gateway.lock().unwrap().is_some() {
                    let sid = require_str(&params, "sessionId")?;
                    let session = self.session_summary(&sid)?;
                    anyhow::ensure!(session.backend == "dsh", "image/not-hosted");
                    let root = session.cwd.as_deref().ok_or_else(|| anyhow!("image/no-workspace"))?;
                    let conn = self.host_connection().await?;
                    let bytes = Box::pin(conn.workspace_image_bytes(&sid, root, &path, clipboard_images::LIMIT)).await?;
                    clipboard_images::image_url(&bytes)
                } else {
                    clipboard_images::workspace_image(&cwd, &path)
                }
            }
            "files/read" => {
                let cwd = self.resolve_cwd(&params);
                let rel = require_str(&params, "path")?;
                let mut content = read_workspace_file(&cwd, &rel, 256 * 1024 + 1)?;
                let truncated = content.len() > 256 * 1024;
                if truncated {
                    let mut end = 256 * 1024;
                    while !content.is_char_boundary(end) { end -= 1; }
                    content.truncate(end);
                }
                let binary = content.as_bytes().contains(&0);
                Ok(json!({ "path": rel, "content": content, "truncated": truncated, "binary": binary }))
            }
            "files/search" => {
                let cwd = self.resolve_cwd(&params);
                let query = params.get("query").and_then(Value::as_str).unwrap_or("");
                let limit = params.get("limit").and_then(Value::as_u64).unwrap_or(50) as usize;
                Ok(serde_json::to_value(search_workspace_files(&cwd, query, limit)?)?)
            }
            "git/review" | "git/reviewStats" | "git/reviewContext" | "git/reviewStage" | "git/reviewCommit" => {
                self.git_review(action, params).await
            }
            "git/status" => {
                let cwd = self.resolve_cwd(&params);
                Ok(serde_json::to_value(git_status_info(&cwd))?)
            }
            "shell/run" => {
                let cwd = self.resolve_cwd(&params);
                let cmd = require_str(&params, "command")?;
                run_foreground_shell(&cwd, &cmd)
            }

            "terminal/shells" => Ok(serde_json::to_value(available_shells())?),
            "terminal/list" => Ok(serde_json::to_value(self.terminals.list())?),
            "terminal/create" => {
                let cwd = self.resolve_cwd(&params);
                let shell = params.get("shell").and_then(Value::as_str);
                let title = params.get("title").and_then(Value::as_str);
                let owner = params.get("owner").and_then(Value::as_str).unwrap_or("@host");
                let cols = params.get("cols").and_then(Value::as_u64).map(|v| v as u16);
                let rows = params.get("rows").and_then(Value::as_u64).map(|v| v as u16);
                let info = self.terminals.create(&cwd, shell, title, owner, cols, rows)?;
                Ok(serde_json::to_value(info)?)
            }
            "terminal/read" => {
                let id = require_str(&params, "id")?;
                let offset = params.get("offset").and_then(Value::as_u64).unwrap_or(0);
                self.terminals.read(&id, offset)
            }
            "terminal/write" => {
                let id = require_str(&params, "id")?;
                // A single space, Tab or CR is a complete terminal keystroke.
                // Never broadcast input as output: the shell controls echo.
                let data = params.get("data").and_then(Value::as_str)
                    .ok_or_else(|| anyhow!("missing terminal data"))?;
                self.terminals.write(&id, data)?;
                Ok(json!({ "ok": true }))
            }
            "terminal/resize" => {
                let id = require_str(&params, "id")?;
                let cols = params.get("cols").and_then(Value::as_u64).unwrap_or(120) as u16;
                let rows = params.get("rows").and_then(Value::as_u64).unwrap_or(32) as u16;
                self.terminals.resize(&id, cols, rows)?;
                Ok(json!({ "ok": true }))
            }
            "terminal/rename" => {
                let id = require_str(&params, "id")?;
                let title = require_str(&params, "title")?;
                self.terminals.rename(&id, &title)?;
                Ok(json!({ "ok": true }))
            }
            "terminal/close" => {
                let id = require_str(&params, "id")?;
                self.terminals.close(&id)?;
                Ok(json!({ "ok": true }))
            }

            "agents/scan" => {
                let st = self.state.lock().unwrap();
                let list = scan_backends(
                    &st.custom_backends,
                    &st.backend_path_overrides,
                    &self.dsh_home,
                );
                Ok(serde_json::to_value(list)?)
            }
            "agents/addCustomAcp" => self.add_custom_acp(params),
            "agents/removeCustomAcp" => self.remove_custom_acp(params),
            "agents/setPathOverride" => self.set_backend_path_override(params),
            "agents/instructionsList" => {
                let cwd = self.resolve_cwd(&params);
                Ok(serde_json::to_value(list_instruction_files(&cwd))?)
            }
            "agents/instructionsRead" => {
                let cwd = self.resolve_cwd(&params);
                let file = require_str(&params, "file")?;
                Ok(json!({ "file": file, "content": read_instruction_file(&cwd, &file)? }))
            }
            "agents/instructionsWrite" => {
                let cwd = self.resolve_cwd(&params);
                let file = require_str(&params, "file")?;
                let content = params.get("content").and_then(Value::as_str).unwrap_or("");
                write_instruction_file(&cwd, &file, content)?;
                Ok(json!({ "ok": true }))
            }
            "agents/handoff" => self.create_handoff(params),

            "channels/list" => Ok(serde_json::to_value(self.channels())?),
            "channels/save" => self.save_channel(params),
            "channels/delete" => self.delete_channel(params),
            "channels/route" => self.set_agent_channel_route(params),
            "channels/test" => {
                let id = require_str(&params, "id")?;
                let ch = self
                    .find_channel(&id)
                    .ok_or_else(|| anyhow!("channel {id} not found"))?;
                Ok(serde_json::to_value(test_channel(&ch).await)?)
            }

            "remote/list" => Ok(serde_json::to_value(&self.state.lock().unwrap().remote_hosts)?),
            "remote/save" => self.save_remote_host(params),
            "remote/delete" => self.delete_remote_host(params),
            "remote/probe" => self.probe_remote_host(params),
            "remote/computers" => {
                let list = self.state.lock().unwrap().paired_computers.clone();
                Ok(self.paired_computers_json(&list))
            }
            "remote/pairComputer" => self.pair_computer(params).await,
            "remote/connectComputer" => self.connect_computer(params).await,
            "remote/disconnectComputer" => self.disconnect_computer().await,
            "remote/forgetComputer" => self.forget_computer(params).await,
            a if a.starts_with("account/") => self.account(a, params).await,
            "remote/gatewaySessionAccess" => self.set_session_access(params).await,
            "remote/gatewayStart" => self.start_gateway().await,
            a if a.starts_with("remote/gateway") => self.gateway(a, params).await,
            a if a.starts_with("remote/account") => self.remote_account(a, params).await,
            "share/exportReplay" => {
                let sid = require_str(&params, "sessionId")?;
                let ttl = params.get("ttlDays").and_then(Value::as_u64).unwrap_or(30) as u32;
                let tr = self.get_or_create_transcript(&sid);
                Ok(serde_json::to_value(build_share_replay(&tr, ttl)?)?)
            }
            "share/exportCode" => self.store.export_redacted_share_code(),
            "share/restorePoint" => {
                let label = params.get("label").and_then(Value::as_str).unwrap_or("manual");
                let path = self.store.create_restore_point(label)?;
                Ok(json!({ "path": path.to_string_lossy() }))
            }

            a if a.starts_with("schedules/") || a.starts_with("mcp/") || a.starts_with("plugins/") => {
                self.management(a, params).await
            }


            "migrate/preview" => Ok(serde_json::to_value(preview_all_migrations())?),
            "migrate/run" => {
                let source = require_str(&params, "source")?;
                let dry_run = params.get("dryRun").and_then(Value::as_bool).unwrap_or(false);
                let result = run_migration(&source, &self.dsh_home, dry_run, None)?;
                Ok(serde_json::to_value(result)?)
            }

            "dsh/rpc" => {
                let method = require_str(&params, "method")?;
                let args = params.get("args").cloned().unwrap_or_else(|| json!({}));
                let guard = self.connection.read().await;
                let conn = guard
                    .as_ref()
                    .ok_or_else(|| anyhow!("DSH runtime is not connected"))?;
                conn.rpc_call(&method, args).await
            }
            "dsh/http" => {
                let method = require_str(&params, "method")?;
                let path = require_str(&params, "path")?;
                let body = params.get("body").cloned();
                let guard = self.connection.read().await;
                let conn = guard
                    .as_ref()
                    .ok_or_else(|| anyhow!("DSH runtime is not connected"))?;
                conn.http_request(&method, &path, body).await
            }

            other => bail!("unknown dispatch action: {other}"),
        }
    }

    async fn list_sessions(&self, params: Value) -> Result<Value> {
        let cwd = params.get("cwd").and_then(Value::as_str);
        if let Some(conn) = self.connection.read().await.as_ref() {
            self.sync_host_sessions(conn).await?;
        }
        let mut list = self.state.lock().unwrap().local_sessions.clone();
        if let Some(dir) = cwd {
            list.retain(|s| s.cwd.as_deref() == Some(dir));
        }
        list.sort_by(|a, b| b.pinned.cmp(&a.pinned).then(b.updated_at.cmp(&a.updated_at)));
        Ok(serde_json::to_value(list)?)
    }

    async fn create_session(&self, params: Value) -> Result<Value> {
        let setup: Option<OwedSetup> = serde_json::from_value(params["setup"].clone())?;
        let cwd = self.resolve_cwd(&params).to_string_lossy().into_owned();
        let backend = params
            .get("backend")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| self.settings().active_backend);
        let title = params
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("New Session")
            .to_owned();
        let mut preset = params
            .get("preset")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| self.settings().default_preset);
        let permission = params
            .get("permission")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| self.settings().default_permission);
        let model = params
            .get("model")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| self.settings().default_model);

        let session_id = match backend.as_str() {
            "dsh" => {
                let conn = self.host_connection().await?;
                let agent_preset = params["preset"].as_str().filter(|p|!p.is_empty());
                let workspace=params["workspaceId"].as_str().filter(|id| {
                    !self.state.lock().unwrap().workspaces.iter().any(|w| w.id==*id)
                });
                let created = conn.create_session_in(workspace, &cwd, agent_preset).await?;
                let id = require_str(&created, "sessionId")?;
                if let Some(p) = created["agentPreset"].as_str() {
                    preset = p.to_owned();
                }
                self.active_host_sessions.lock().unwrap().insert(id.clone());
                id
            }
            "shell" => format!("shell-{}", uuid::Uuid::new_v4()),
            b if b.starts_with("acp:") => {
                let st = self.state.lock().unwrap();
                let agents = scan_backends(&st.custom_backends, &st.backend_path_overrides, &self.dsh_home);
                if !agents.iter().any(|a| a.id == b && a.kind == "acp" && a.installed) {
                    bail!("session/backend-unavailable: {b}");
                }
                format!("acp-{}", uuid::Uuid::new_v4())
            }
            _ => bail!("unsupported backend: {backend}"),
        };

        let ts = now_ms();
        let summary = SessionSummary {
            id: session_id.clone(),
            title: title.clone(),
            cwd: Some(cwd.clone()),
            workspace_id: params
                .get("workspaceId")
                .and_then(Value::as_str)
                .map(str::to_owned)
                .or_else(|| self.state.lock().unwrap().workspaces.first().map(|w| w.id.clone())),
            folder_id: params
                .get("folderId")
                .and_then(Value::as_str)
                .map(str::to_owned),
            parent_session_id: params
                .get("parentSessionId")
                .and_then(Value::as_str)
                .map(str::to_owned),
            backend: backend.clone(),
            model: Some(model.clone()),
            effort: Some(self.settings().default_effort),
            permission: permission.clone(),
            preset: preset.clone(),
            state: SessionStateKind::Idle,
            unread: false,
            pinned: false,
            archived: false,
            message_count: 0,
            updated_at: ts,
            created_at: ts,
            preview: String::new(),
            held_by_pid: None,
        };

        {
            let mut st = self.state.lock().unwrap();
            st.local_sessions.retain(|s| s.id != session_id);
            st.local_sessions.insert(0, summary.clone());
            if backend=="dsh" && let Some(setup)=setup {
                st.owed_setups.insert(session_id.clone(), setup);
            }
            self.store.save(&st)?;
        }
        {
            let mut reducers = self.reducers.lock().unwrap();
            let mut r = TranscriptReducer::new(&session_id);
            r.state.title = title;
            r.state.cwd = Some(cwd);
            r.state.backend = backend;
            r.state.model = model;
            r.state.permission = permission;
            r.state.preset = preset;
            reducers.insert(session_id.clone(), r);
        }

        self.emit(ServerEvent::SessionUpdated {
            session: summary.clone(),
        });
        Ok(serde_json::to_value(summary)?)
    }

    async fn prompt_session(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let mode = params.get("mode").and_then(Value::as_str).unwrap_or("now");
        let attachments = params
            .get("attachments")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        let session = self.session_summary(&sid)?;
        let text = if session.backend == "dsh" && !attachments.is_empty() && params["text"] == "" {
            String::new()
        } else {
            require_str(&params, "text")?
        };
        if session.backend == "dsh" {
            if text.starts_with('!') {
                bail!("session/shell-required: open a local shell session for ! commands");
            }
            self.apply_owed_setup(&sid).await?;
            return self.prompt_host_session(session, &text, mode, &attachments, params["requestId"].as_str()).await;
        }
        if session.backend == "shell" && !text.starts_with('!') {
            bail!("session/host-required: create a DSH session for model prompts");
        }
        if session.backend.starts_with("acp:") {
            if !attachments.is_empty() {
                bail!("session/attachments-unsupported: ACP supports text only");
            }
            if text.starts_with('!') {
                bail!("session/shell-required: open a local shell session for ! commands");
            }
        }
        let (backend, cwd) = {
            let mut reducers = self.reducers.lock().unwrap();
            let reducer = reducers
                .entry(sid.clone())
                .or_insert_with(|| host::from_summary(&session));
            let next_seq = reducer.state.cursor + 1;
            let ts = now_ms();
            let _ = reducer.apply_durable_event(&json!({
                "type": "turn/start",
                "seq": next_seq,
                "time": ts
            }));
            let _ = reducer.apply_durable_event(&json!({
                "type": "user/message",
                "seq": next_seq + 1,
                "time": ts + 1,
                "data": { "source": { "kind": "user" }, "content": [{ "type": "text", "text": text }] }
            }));
            (
                reducer.state.backend.clone(),
                reducer
                    .state
                    .cwd
                    .clone()
                    .unwrap_or_else(|| ".".to_owned()),
            )
        };

        if let Some(cmd_line) = text.strip_prefix("!!") {
            let shell_res = run_foreground_shell(Path::new(&cwd), cmd_line.trim())?;
            let reply = format!(
                "<bash-stdout exit={}>\n{}{}\n</bash-stdout>",
                shell_res["exitCode"],
                shell_res["stdout"].as_str().unwrap_or(""),
                shell_res["stderr"].as_str().unwrap_or("")
            );
            return self.settle_assistant_reply(&sid, &reply);
        }
        if let Some(cmd_line) = text.strip_prefix('!') {
            let shell_res = run_foreground_shell(Path::new(&cwd), cmd_line.trim())?;
            let reply = format!(
                "```text\n$ {}\n{}{}\n[exit {}]\n```",
                cmd_line.trim(),
                shell_res["stdout"].as_str().unwrap_or(""),
                shell_res["stderr"].as_str().unwrap_or(""),
                shell_res["exitCode"]
            );
            return self.settle_assistant_reply(&sid, &reply);
        }

        if backend.starts_with("acp:") {
            let result = self.resolve_acp_launch(&backend).and_then(|(cmd, args, env_map)| {
                run_acp_single_turn(&cmd, &args, Path::new(&cwd), &text, &env_map)
            });
            match result {
                Ok(reply) => return self.settle_assistant_reply(&sid, &reply),
                Err(error) => {
                    if let Some(reducer) = self.reducers.lock().unwrap().get_mut(&sid) {
                        let seq = reducer.state.cursor + 1;
                        let _ = reducer.apply_durable_event(&json!({
                            "type": "turn/end", "seq": seq, "time": now_ms(),
                            "data": { "reason": { "kind": "error", "error": { "message": error.to_string() } } }
                        }));
                    }
                    return Err(error);
                }
            }
        }

        bail!("unsupported backend: {backend}")
    }

    fn settle_assistant_reply(&self, sid: &str, text: &str) -> Result<Value> {
        let (tr, message_count) = {
            let mut reducers = self.reducers.lock().unwrap();
            let reducer = reducers
                .entry(sid.to_owned())
                .or_insert_with(|| TranscriptReducer::new(sid));
            let seq = reducer.state.cursor + 1;
            let ts = now_ms();
            let _ = reducer.apply_durable_event(&json!({
                "type": "assistant/message",
                "seq": seq,
                "time": ts,
                "data": { "content": [{ "type": "text", "text": text }] }
            }));
            let _ = reducer.apply_durable_event(&json!({
                "type": "turn/end",
                "seq": seq + 1,
                "time": ts + 1
            }));
            (reducer.clone().visible(), reducer.state.items.len())
        };

        {
            let mut st = self.state.lock().unwrap();
            if let Some(s) = st.local_sessions.iter_mut().find(|s| s.id == sid) {
                s.message_count = message_count;
                s.updated_at = now_ms();
                s.preview = text.chars().take(120).collect();
                s.state = SessionStateKind::Idle;
                let updated = s.clone();
                let _ = self.store.save(&st);
                self.emit(ServerEvent::SessionUpdated { session: updated });
            }
        }

        self.emit(ServerEvent::TranscriptUpdated {
            transcript: tr.clone(),
        });
        Ok(serde_json::to_value(tr)?)
    }

    async fn cancel_session(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        if self.session_summary(&sid)?.backend == "dsh" {
            self.host_connection().await?.cancel_session(&sid).await?;
            return Ok(json!({"ok":true}));
        }
        let mut reducers = self.reducers.lock().unwrap();
        if let Some(r) = reducers.get_mut(&sid) {
            r.state.running = false;
            r.state.working_activity.clear();
        }
        Ok(json!({ "ok": true }))
    }

    async fn rename_session(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let title = require_str(&params, "title")?;
        if self.session_summary(&sid)?.backend == "dsh" {
            self.host_connection().await?
                .rpc_call("session/rename", json!({ "request": { "sessionId": sid, "title": title } }))
                .await?;
        }
        {
            let mut st = self.state.lock().unwrap();
            st.session_titles.insert(sid.clone(), title.clone());
            if let Some(s) = st.local_sessions.iter_mut().find(|s| s.id == sid) {
                s.title = title.clone();
            }
            self.store.save(&st)?;
        }
        if let Some(r) = self.reducers.lock().unwrap().get_mut(&sid) {
            r.state.title = title.clone();
        }
        Ok(json!({ "sessionId": sid, "title": title }))
    }

    fn toggle_session_flag(&self, params: Value, flag: &str) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let val = params.get("value").and_then(Value::as_bool);
        let mut st = self.state.lock().unwrap();
        let next = if flag == "pin" {
            let v = val.unwrap_or(!st.pinned_sessions.contains(&sid));
            if v {
                st.pinned_sessions.insert(sid.clone());
            } else {
                st.pinned_sessions.remove(&sid);
            }
            if let Some(s) = st.local_sessions.iter_mut().find(|s| s.id == sid) {
                s.pinned = v;
            }
            v
        } else {
            let v = val.unwrap_or(!st.archived_sessions.contains(&sid));
            if v {
                st.archived_sessions.insert(sid.clone());
            } else {
                st.archived_sessions.remove(&sid);
            }
            if let Some(s) = st.local_sessions.iter_mut().find(|s| s.id == sid) {
                s.archived = v;
            }
            v
        };
        self.store.save(&st)?;
        Ok(json!({ "sessionId": sid, "flag": flag, "value": next }))
    }

    fn delete_sessions(&self, params: Value) -> Result<Value> {
        let ids: Vec<String> = params
            .get("sessionIds")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).map(str::to_owned).collect())
            .unwrap_or_default();
        let mut st = self.state.lock().unwrap();
        st.local_sessions.retain(|s| !ids.contains(&s.id));
        for id in &ids {
            st.pinned_sessions.remove(id);
            st.archived_sessions.remove(id);
            st.session_titles.remove(id);
            st.owed_setups.remove(id);
        }
        self.store.save(&st)?;
        let mut reducers = self.reducers.lock().unwrap();
        for id in &ids {
            reducers.remove(id);
        }
        Ok(json!({ "deleted": ids.len() }))
    }

    async fn fork_session(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let source = self.session_summary(&sid)?;
        if source.backend == "dsh" { return self.branch_session(params, false).await; }
        if params.get("seq").is_some() { bail!("session/fork-unavailable"); }
        let new_id = format!("local-{}", uuid::Uuid::new_v4());
        let ts = now_ms();

        let forked_state = {
            let mut reducers = self.reducers.lock().unwrap();
            let base = reducers
                .entry(sid.clone())
                .or_insert_with(|| host::from_summary(&source))
                .clone();
            let mut forked = base;
            forked.state.session_id = new_id.clone();
            forked.state.title = format!("{} (fork)", forked.state.title);
            let st_clone = forked.state.clone();
            reducers.insert(new_id.clone(), forked);
            st_clone
        };

        let summary = SessionSummary {
            id: new_id.clone(),
            title: forked_state.title.clone(),
            cwd: forked_state.cwd.clone(),
            workspace_id: None,
            folder_id: None,
            parent_session_id: Some(sid),
            backend: forked_state.backend.clone(),
            model: Some(forked_state.model.clone()),
            effort: Some(forked_state.effort.clone()),
            permission: forked_state.permission.clone(),
            preset: forked_state.preset.clone(),
            state: SessionStateKind::Idle,
            unread: false,
            pinned: false,
            archived: false,
            message_count: forked_state.items.len(),
            updated_at: ts,
            created_at: ts,
            preview: forked_state
                .items
                .last()
                .map(|i| i.text.chars().take(100).collect())
                .unwrap_or_default(),
            held_by_pid: None,
        };
        let mut st = self.state.lock().unwrap();
        st.local_sessions.insert(0, summary.clone());
        self.store.save(&st)?;
        Ok(json!({"id": new_id, "leftQueued": 0, "queueStateUnknown": false}))
    }

    fn session_tree(&self, params: Value) -> Result<Value> {
        let active_id = params.get("sessionId").and_then(Value::as_str).unwrap_or("");
        let st = self.state.lock().unwrap();
        let nodes: Vec<SessionTreeNode> = st
            .local_sessions
            .iter()
            .map(|s| SessionTreeNode {
                id: s.id.clone(),
                parent_id: s.parent_session_id.clone(),
                title: s.title.clone(),
                branch_turn: None,
                message_count: s.message_count,
                active: s.id == active_id,
                updated_at: s.updated_at,
            })
            .collect();
        Ok(serde_json::to_value(nodes)?)
    }

    fn export_session(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let reducers = self.reducers.lock().unwrap();
        let md = reducers
            .get(&sid)
            .map(TranscriptReducer::export_markdown)
            .unwrap_or_else(|| format!("# Session {sid}\n"));
        Ok(json!({ "sessionId": sid, "markdown": md }))
    }

    fn copy_reply(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let n = params.get("index").and_then(Value::as_u64).unwrap_or(1) as usize;
        let reducers = self.reducers.lock().unwrap();
        let text = reducers
            .get(&sid)
            .and_then(|r| r.nth_latest_assistant_reply(n))
            .unwrap_or("")
            .to_owned();
        Ok(json!({ "text": text }))
    }

    fn recap_session(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let reducers = self.reducers.lock().unwrap();
        let recap = reducers
            .get(&sid)
            .map(TranscriptReducer::build_recap)
            .unwrap_or_else(|| json!({ "summary": "Empty session.", "suggestedTitle": sid }));
        Ok(recap)
    }

    fn save_draft(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let text = params.get("text").and_then(Value::as_str).unwrap_or("");
        let mut st = self.state.lock().unwrap();
        if text.is_empty() {
            st.drafts.remove(&sid);
        } else {
            st.drafts.insert(sid, text.to_owned());
        }
        self.store.save(&st)?;
        Ok(json!({ "ok": true }))
    }

    async fn respond_approval(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let event_id = require_str(&params, "eventId")?;
        let decision = require_str(&params, "decision")?;
        let outcome = match decision.as_str() {
            "allowed-once" | "rejected" => json!({"kind":"result","value":decision}),
            "next" => json!({"kind":"next"}),
            _ => bail!("invalid approval decision"),
        };
        self.answer_pending(&sid, &event_id, outcome, true).await?;
        Ok(json!({ "ok": true, "eventId": event_id, "decision": decision }))
    }

    async fn respond_question(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let event_id = require_str(&params, "eventId")?;
        let outcome = if params["cancel"] == true {
            json!({"kind":"rejected","error":{"name":"UserQuestionError","message":"declined"}})
        } else {
            let answers = params["answers"].as_array().ok_or_else(|| anyhow!("missing answers"))?;
            json!({"kind":"result","value":{"answers":answers}})
        };
        self.answer_pending(&sid, &event_id, outcome, false).await?;
        Ok(json!({ "ok": true, "eventId": event_id }))
    }

    fn query_trajectory(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let query = params.get("query").and_then(Value::as_str).unwrap_or("");
        let tr = self.get_or_create_transcript(&sid);
        let filtered = filter_trajectory_steps(&tr.trajectory.steps, query);
        Ok(json!({
            "steps": filtered,
            "hotspots": tr.trajectory.hotspots
        }))
    }

    fn list_jobs(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params,"sessionId")?;
        let slot=self.follow.lock().unwrap();
        let active=slot.as_ref().filter(|f|f.sid==sid).ok_or_else(||anyhow!("session/not-following"))?;
        let live=active.live.lock().unwrap();
        if let Some(error)=&live.failure {bail!("{error}");}
        if let Some(error)=&live.reducer.state.jobs_error {bail!("{error}");}
        Ok(serde_json::to_value(&live.reducer.state.jobs)?)
    }

    async fn kill_job(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let job_id = require_str(&params, "jobId")?;
        let result = self.host_connection().await?
            .rpc_call("job/kill", json!({ "request": { "sessionId": sid, "jobId": job_id } }))
            .await?;
        // features_api.dart::killJob: only job/list can confirm the terminal state.
        match result["outcome"].as_str() {
            Some("requested") => Ok(json!(true)),
            Some("already-finished") => Ok(json!(false)),
            _ => bail!("job/kill: invalid outcome"),
        }
    }

    fn create_workspace(&self, params: Value) -> Result<Value> {
        let path = require_str(&params, "path")?;
        let name = params
            .get("name")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| {
                Path::new(&path)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("workspace")
                    .to_owned()
            });
        let git = git_status_info(Path::new(&path));
        let mut st = self.state.lock().unwrap();
        let rec = WorkspaceRecord {
            id: format!("ws-{}", uuid::Uuid::new_v4()),
            name,
            path,
            exec_host_id: params
                .get("execHostId")
                .and_then(Value::as_str)
                .map(str::to_owned),
            git_branch: if git.is_repo { Some(git.branch) } else { None },
            order: st.workspaces.len() as i32,
        };
        st.workspaces.push(rec.clone());
        self.store.save(&st)?;
        Ok(serde_json::to_value(rec)?)
    }

    fn delete_workspace(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let mut st = self.state.lock().unwrap();
        st.workspaces.retain(|w| w.id != id);
        self.store.save(&st)?;
        Ok(json!({ "ok": true }))
    }

    fn create_folder(&self, params: Value) -> Result<Value> {
        let name = require_str(&params, "name")?;
        let icon = params
            .get("icon")
            .and_then(Value::as_str)
            .unwrap_or("folder")
            .to_owned();
        let folder = SessionFolder {
            id: format!("fld-{}", uuid::Uuid::new_v4()),
            name,
            icon,
            session_ids: Vec::new(),
        };
        let mut st = self.state.lock().unwrap();
        st.folders.push(folder.clone());
        self.store.save(&st)?;
        Ok(serde_json::to_value(folder)?)
    }

    fn assign_folder(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let folder_id = params.get("folderId").and_then(Value::as_str).map(str::to_owned);
        let mut st = self.state.lock().unwrap();
        for f in &mut st.folders {
            f.session_ids.retain(|id| id != &sid);
            if folder_id.as_deref() == Some(f.id.as_str()) {
                f.session_ids.push(sid.clone());
            }
        }
        if let Some(s) = st.local_sessions.iter_mut().find(|s| s.id == sid) {
            s.folder_id = folder_id;
        }
        self.store.save(&st)?;
        Ok(json!({ "ok": true }))
    }

    fn delete_folder(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let mut st = self.state.lock().unwrap();
        st.folders.retain(|f| f.id != id);
        for s in &mut st.local_sessions {
            if s.folder_id.as_deref() == Some(id.as_str()) {
                s.folder_id = None;
            }
        }
        self.store.save(&st)?;
        Ok(json!({ "ok": true }))
    }

    fn add_custom_acp(&self, params: Value) -> Result<Value> {
        let name = require_str(&params, "name")?;
        let command = require_str(&params, "command")?;
        let args: Vec<String> = params
            .get("args")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).map(str::to_owned).collect())
            .unwrap_or_default();
        let id = format!(
            "acp:custom-{}",
            name.to_ascii_lowercase()
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
                .collect::<String>()
        );
        let entry = AgentBackendInfo {
            id: id.clone(),
            name,
            kind: "acp".to_owned(),
            command,
            args,
            installed: false,
            version: None,
            resolved_path: None,
            auth_status: "custom".to_owned(),
            default_model: None,
            default_mode: Some("default".to_owned()),
            default_effort: None,
            capabilities: vec!["streaming".to_owned(), "tools".to_owned(), "acp".to_owned()],
            custom: true,
        };
        let mut st = self.state.lock().unwrap();
        st.custom_backends.retain(|b| b.id != id);
        st.custom_backends.push(entry.clone());
        self.store.save(&st)?;
        Ok(serde_json::to_value(entry)?)
    }

    fn remove_custom_acp(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let mut st = self.state.lock().unwrap();
        st.custom_backends.retain(|b| b.id != id);
        self.store.save(&st)?;
        Ok(json!({ "ok": true }))
    }

    fn set_backend_path_override(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let path = params.get("path").and_then(Value::as_str).unwrap_or("").trim();
        let mut st = self.state.lock().unwrap();
        if path.is_empty() {
            st.backend_path_overrides.remove(&id);
        } else {
            st.backend_path_overrides.insert(id, path.to_owned());
        }
        self.store.save(&st)?;
        Ok(json!({ "ok": true }))
    }

    fn create_handoff(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let target = require_str(&params, "targetBackend")?;
        let tr = self.get_or_create_transcript(&sid);
        let msgs: Vec<(String, String)> = tr
            .items
            .iter()
            .map(|i| (format!("{:?}", i.role), i.text.clone()))
            .collect();
        let files: Vec<String> = tr.changes.iter().map(|c| c.path.clone()).collect();
        let bundle = build_handoff_bundle(
            &tr.backend,
            &target,
            &tr.title,
            &msgs,
            &files,
            &tr.goal.objective,
        );
        Ok(json!({ "handoffMarkdown": bundle }))
    }

    fn save_channel(&self, params: Value) -> Result<Value> {
        let base_url = require_str(&params, "baseUrl")?;
        validate_channel_url(&base_url)?;
        let id = params
            .get("id")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| format!("ch-{}", uuid::Uuid::new_v4()));
        let protocol: ChannelProtocol = params
            .get("protocol")
            .cloned()
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or(ChannelProtocol::OpenaiChat);
        let api_key = params
            .get("apiKey")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let masked = api_key.as_deref().map(mask_secret).unwrap_or_default();
        let channel = ModelChannel {
            id: id.clone(),
            name: params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("Custom Channel")
                .to_owned(),
            protocol,
            base_url,
            api_key_masked: masked,
            api_key,
            transport: params
                .get("transport")
                .and_then(Value::as_str)
                .unwrap_or("gateway")
                .to_owned(),
            models: params
                .get("models")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                .unwrap_or_default(),
            slots: params
                .get("slots")
                .cloned()
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_default(),
            fallback_ids: params
                .get("fallbackIds")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                .unwrap_or_default(),
            headers: params
                .get("headers")
                .cloned()
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_default(),
            extra_env: params
                .get("extraEnv")
                .cloned()
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_default(),
            enabled: params.get("enabled").and_then(Value::as_bool).unwrap_or(true),
        };
        let mut st = self.state.lock().unwrap();
        if let Some(pos) = st.channels.iter().position(|c| c.id == id) {
            let mut next = channel.clone();
            if next.api_key.is_none() {
                next.api_key = st.channels[pos].api_key.clone();
                next.api_key_masked = st.channels[pos].api_key_masked.clone();
            }
            st.channels[pos] = next.clone();
            self.store.save(&st)?;
            return Ok(serde_json::to_value(next)?);
        }
        st.channels.push(channel.clone());
        self.store.save(&st)?;
        Ok(serde_json::to_value(channel)?)
    }

    fn delete_channel(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let mut st = self.state.lock().unwrap();
        st.channels.retain(|c| c.id != id);
        st.agent_channel_routes.retain(|_, v| v != &id);
        self.store.save(&st)?;
        Ok(json!({ "ok": true }))
    }

    fn set_agent_channel_route(&self, params: Value) -> Result<Value> {
        let agent = require_str(&params, "agent")?;
        let channel_id = params.get("channelId").and_then(Value::as_str).unwrap_or("");
        let mut st = self.state.lock().unwrap();
        if channel_id.is_empty() {
            st.agent_channel_routes.remove(&agent);
        } else {
            st.agent_channel_routes.insert(agent, channel_id.to_owned());
        }
        self.store.save(&st)?;
        Ok(serde_json::to_value(&st.agent_channel_routes)?)
    }

    fn save_remote_host(&self, params: Value) -> Result<Value> {
        let host = RemoteHost {
            id: params
                .get("id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| format!("host-{}", uuid::Uuid::new_v4())),
            name: require_str(&params, "name")?,
            kind: params.get("kind").and_then(Value::as_str).unwrap_or("ssh").to_owned(),
            address: require_str(&params, "address")?,
            port: params.get("port").and_then(Value::as_u64).unwrap_or(22) as u16,
            username: params.get("username").and_then(Value::as_str).map(str::to_owned),
            fingerprint: params.get("fingerprint").and_then(Value::as_str).map(str::to_owned),
            relay_url: params.get("relayUrl").and_then(Value::as_str).map(str::to_owned),
            has_dsh: params.get("hasDsh").and_then(Value::as_bool).unwrap_or(true),
            connected: false,
            latency_ms: None,
        };
        let mut st = self.state.lock().unwrap();
        st.remote_hosts.retain(|h| h.id != host.id);
        st.remote_hosts.push(host.clone());
        self.store.save(&st)?;
        Ok(serde_json::to_value(host)?)
    }

    fn paired_computers_json(&self, list: &[PairedComputer]) -> Value {
        let active_id = self
            .active_gateway
            .lock()
            .unwrap()
            .as_ref()
            .filter(|t| !t.session.is_closed())
            .map(|t| t.computer_id.clone());
        let rows: Vec<Value> = list
            .iter()
            .map(|c| {
                let mut v = serde_json::to_value(c).unwrap_or(Value::Null);
                if let Some(obj) = v.as_object_mut() {
                    obj.insert(
                        "connected".to_owned(),
                        Value::Bool(active_id.as_deref() == Some(c.id.as_str())),
                    );
                }
                v
            })
            .collect();
        Value::Array(rows)
    }

    async fn pair_computer(&self, params: Value) -> Result<Value> {
        let link = require_str(&params, "link")?;
        let parsed = parse_pair_link(&link)?;
        let device_name = params
            .get("deviceName")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("dsh-nsh mobile")
            .to_owned();
        let platform = std::env::consts::OS.to_owned();
        let identity = GatewayIdentity::load_or_create(self.store.root())?;
        let computer_id = computer_id_from_key(&parsed.key);

        let _guard = self.lifecycle.lock().await;
        let (mut tunnel, agents_port, winning_addr) = connect_paired_computer(
            &computer_id,
            &parsed.addresses,
            &parsed.key,
            &identity,
            &device_name,
            &platform,
            Some(&parsed.secret),
        )
        .await?;

        let host_name = if !tunnel.session.host.name.is_empty() {
            tunnel.session.host.name.clone()
        } else if !parsed.name.is_empty() {
            parsed.name.clone()
        } else {
            winning_addr.clone()
        };
        let host_platform = tunnel.session.host.platform.clone();

        let mut addresses = vec![winning_addr];
        for a in parsed.addresses {
            if !addresses.contains(&a) {
                addresses.push(a);
            }
        }
        let computer = PairedComputer {
            id: computer_id.clone(),
            name: host_name,
            public_key: parsed.key,
            addresses,
            platform: host_platform,
            relay_url: parsed.relay,
            last_connected_at: touch_now(),
        };

        {
            let mut st = self.state.lock().unwrap();
            st.paired_computers.retain(|c| c.id != computer.id);
            st.paired_computers.insert(0, computer.clone());
            self.store.save(&st)?;
        }

        let (dsh_base_url, dsh_token) = tunnel.open_dsh(agents_port).await?;
        let conn = DshConnection::connect(&dsh_base_url, &dsh_token, true).await
            .map_err(|_| anyhow!("gateway/session-login-failed"))?;
        self.children.clear();
        self.account_feed.clear();
        self.reset_session_watches();
        self.active_host_sessions.lock().unwrap().clear();
        self.sync_host_sessions(&conn).await?;
        self.active_gateway.lock().unwrap().replace(tunnel);
        self.catalog.refresh(conn.clone());
        *self.connection.write().await = Some(conn);
        self.runtime.set_connected(true);

        let status = self.runtime.status();
        self.emit(ServerEvent::RuntimeChanged {
            status: status.clone(),
        });
        let mut comp_json = serde_json::to_value(&computer)?;
        if let Some(obj) = comp_json.as_object_mut() {
            obj.insert("connected".to_owned(), Value::Bool(true));
        }
        Ok(json!({ "computer": comp_json, "status": status }))
    }

    async fn connect_computer(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let existing = self
            .state
            .lock()
            .unwrap()
            .paired_computers
            .iter()
            .find(|c| c.id == id)
            .cloned()
            .ok_or_else(|| anyhow!("paired computer not found: {id}"))?;
        let device_name = params
            .get("deviceName")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("dsh-nsh mobile")
            .to_owned();
        let platform = std::env::consts::OS.to_owned();
        let identity = GatewayIdentity::load_or_create(self.store.root())?;

        let _guard = self.lifecycle.lock().await;
        let (mut tunnel, agents_port, winning_addr) = connect_paired_computer(
            &existing.id,
            &existing.addresses,
            &existing.public_key,
            &identity,
            &device_name,
            &platform,
            None,
        )
        .await?;

        let (dsh_base_url, dsh_token) = tunnel.open_dsh(agents_port).await?;
        let conn = DshConnection::connect(&dsh_base_url, &dsh_token, true).await
            .map_err(|_| anyhow!("gateway/session-login-failed"))?;
        self.children.clear();
        self.account_feed.clear();
        self.reset_session_watches();
        self.active_host_sessions.lock().unwrap().clear();
        self.sync_host_sessions(&conn).await?;
        self.active_gateway.lock().unwrap().replace(tunnel);
        self.catalog.refresh(conn.clone());
        *self.connection.write().await = Some(conn);
        self.runtime.set_connected(true);

        let mut updated = existing;
        updated.last_connected_at = touch_now();
        if updated.addresses.first() != Some(&winning_addr) {
            updated.addresses.retain(|a| a != &winning_addr);
            updated.addresses.insert(0, winning_addr);
        }
        {
            let mut st = self.state.lock().unwrap();
            st.paired_computers.retain(|c| c.id != updated.id);
            st.paired_computers.insert(0, updated.clone());
            self.store.save(&st)?;
        }

        let status = self.runtime.status();
        self.emit(ServerEvent::RuntimeChanged {
            status: status.clone(),
        });
        let mut comp_json = serde_json::to_value(&updated)?;
        if let Some(obj) = comp_json.as_object_mut() {
            obj.insert("connected".to_owned(), Value::Bool(true));
        }
        Ok(json!({ "computer": comp_json, "status": status }))
    }

    async fn disconnect_computer(&self) -> Result<Value> {
        let _guard = self.lifecycle.lock().await;
        self.active_gateway.lock().unwrap().take();
        *self.connection.write().await = None;
        self.catalog.clear();
        self.children.clear();
        self.account_feed.clear();
        self.reset_session_watches();
        self.active_host_sessions.lock().unwrap().clear();
        self.runtime.set_connected(false);
        let status = self.runtime.status();
        self.emit(ServerEvent::RuntimeChanged {
            status: status.clone(),
        });
        Ok(serde_json::to_value(status)?)
    }

    async fn forget_computer(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let is_active = self
            .active_gateway
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|t| t.computer_id == id);
        if is_active {
            let _ = self.disconnect_computer().await;
        }
        let mut st = self.state.lock().unwrap();
        st.paired_computers.retain(|c| c.id != id);
        self.store.save(&st)?;
        Ok(json!({ "ok": true }))
    }

    fn delete_remote_host(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let mut st = self.state.lock().unwrap();
        st.remote_hosts.retain(|h| h.id != id);
        self.store.save(&st)?;
        Ok(json!({ "ok": true }))
    }

    fn probe_remote_host(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let host = self
            .state
            .lock()
            .unwrap()
            .remote_hosts
            .iter()
            .find(|h| h.id == id)
            .cloned()
            .ok_or_else(|| anyhow!("remote host {id} not found"))?;
        let (has_dsh, fp, detail) = probe_ssh_host(&host)?;
        Ok(json!({ "ok": true, "hasDsh": has_dsh, "fingerprint": fp, "detail": detail }))
    }

    fn resolve_acp_launch(&self, backend_id: &str) -> Result<(String, Vec<String>, BTreeMap<String, String>)> {
        let st = self.state.lock().unwrap();
        let all = scan_backends(&st.custom_backends, &st.backend_path_overrides, &self.dsh_home);
        let found = all
            .into_iter()
            .find(|b| b.id == backend_id)
            .ok_or_else(|| anyhow!("unknown backend `{backend_id}`"))?;
        let cmd = found
            .resolved_path
            .unwrap_or_else(|| found.command.clone());
        let env = st
            .agent_channel_routes
            .get(backend_id)
            .and_then(|cid| st.channels.iter().find(|c| c.id == *cid))
            .map(|ch| build_agent_env_for_channel(&self.runtime.status().server_url, ch))
            .unwrap_or_default();
        Ok((cmd, found.args, env))
    }

    fn get_or_create_transcript(&self, sid: &str) -> TranscriptState {
        let mut reducers = self.reducers.lock().unwrap();
        reducers
            .entry(sid.to_owned())
            .or_insert_with(|| TranscriptReducer::new(sid))
            .state
            .clone()
    }

    fn resolve_cwd(&self, params: &Value) -> PathBuf {
        if let Some(p) = params.get("cwd").and_then(Value::as_str)
            && !p.trim().is_empty()
        {
            return PathBuf::from(p);
        }
        self.state
            .lock()
            .unwrap()
            .workspaces
            .first()
            .map(|w| PathBuf::from(&w.path))
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
    }
}

fn require_str(params: &Value, key: &str) -> Result<String> {
    params
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| anyhow!("missing required string field `{key}`"))
}

fn merge_json(target: &mut Value, patch: &Value) {
    if let (Some(t_obj), Some(p_obj)) = (target.as_object_mut(), patch.as_object()) {
        for (k, v) in p_obj {
            match t_obj.get_mut(k) {
                Some(existing) if existing.is_object() && v.is_object() => merge_json(existing, v),
                _ => {
                    t_obj.insert(k.clone(), v.clone());
                }
            }
        }
    }
}

fn default_permissions() -> Vec<Value> {
    vec![
        json!({ "id": "read-only", "label": "Read Only", "description": "Inspect files and git state without writing or executing." }),
        json!({ "id": "workspace-write", "label": "Workspace Write", "description": "Edit files inside the active workspace; confirm external actions." }),
        json!({ "id": "auto", "label": "Auto Review", "description": "Automated policy review for low-risk edits and commands." }),
        json!({ "id": "danger-full-access", "label": "Full Access", "description": "Unrestricted local shell and file operations." }),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[tokio::test]
    #[ignore = "launches an installed local DSH in a disposable home; no model call"]
    async fn installed_host_isolated_create_and_follow() -> Result<()> {
        let dir = tempdir()?;
        anyhow::ensure!(crate::install::detect_dsh(dir.path()).is_some(), "requires installed DSH");
        let svc = DshNshService::new(dir.path().into(), "nsh".into(), 0)?;
        let status = svc.ensure_dsh_connected(false).await?;
        anyhow::ensure!(status.connected);
        anyhow::ensure!(svc.state.lock().unwrap().local_sessions.is_empty(), "test home not isolated");
        let created = svc.create_session(json!({"backend":"dsh","cwd":dir.path()})).await?;
        let id = require_str(&created,"id")?;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
        loop {
            let catalog=svc.read_catalog(json!({"sessionId":id})).await?;
            if catalog["pending"]==false {
                anyhow::ensure!(catalog["errors"]==json!([]),"isolated catalog returned errors: {}",catalog["errors"]);
                anyhow::ensure!(catalog["presets"].as_array().is_some_and(|p|!p.is_empty()),"missing presets");
                break;
            }
            anyhow::ensure!(tokio::time::Instant::now()<deadline,"catalog timeout");
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        loop {
            match svc.load_session(&id).await {
                Ok(view) => { anyhow::ensure!(view["sessionId"] == id); break; }
                Err(e) if e.to_string().contains("session/snapshot-pending") && tokio::time::Instant::now()<deadline => tokio::time::sleep(std::time::Duration::from_millis(50)).await,
                Err(e) => return Err(e),
            }
        }
        svc.stop_dsh().await?;
        Ok(())
    }

    #[tokio::test]
    async fn terminal_accepts_individual_keys_and_reads_only_new_output() -> Result<()> {
        let dir = tempdir()?;
        let svc = DshNshService::new(dir.path().into(), "nsh".into(), 0)?;
        let shell = if cfg!(windows) { "cmd" } else { "sh" };
        let term = svc.dispatch("terminal/create", json!({"shell":shell, "cwd":dir.path()})).await?;
        let id = &term["id"];
        svc.dispatch("terminal/resize", json!({"id":id,"cols":62,"rows":18})).await?;
        // The result must not occur in the command echo.
        let command = if cfg!(windows) { "set /a 71000+823\r" } else { "echo $((71000+823))\r" };
        for key in command.chars() {
            let reply = svc.dispatch("terminal/write", json!({"id":id,"data":key})).await?;
            assert_eq!(reply, json!({"ok":true}));
        }
        let mut offset = 0;
        let mut output = String::new();
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(8);
        loop {
            let chunk = svc.dispatch("terminal/read", json!({"id":id,"offset":offset})).await?;
            assert_eq!(chunk["cols"], 62);
            assert_eq!(chunk["rows"], 18);
            assert_eq!(chunk["reset"], false);
            output.push_str(chunk["data"].as_str().unwrap());
            offset = chunk["offset"].as_u64().unwrap();
            assert_eq!(offset, output.len() as u64);
            if output.contains("71823") { break; }
            anyhow::ensure!(tokio::time::Instant::now() < deadline, "no shell result: {output:?}");
            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        }
        svc.dispatch("terminal/close", json!({"id":id})).await?;
        assert!(svc.dispatch("terminal/read", json!({"id":id})).await.is_err());
        Ok(())
    }

    #[tokio::test]
    async fn offline_shell_runs_but_host_operations_never_fake_success() {
        let dir = tempdir().unwrap();
        let svc = DshNshService::new(dir.path().to_path_buf(), "nsh".to_owned(), 4820).unwrap();

        let boot = svc.dispatch("bootstrap", json!({})).await.unwrap();
        assert_eq!(boot["runtime"]["profile"], "nsh");
        assert_eq!(boot["runtime"]["serverPort"], 4820);
        assert!(boot.get("hive").is_none());
        for key in ["models","presets","skills"] { assert_eq!(boot[key],json!([])); }

        let created = svc
            .dispatch("sessions/create", json!({ "title": "DSH Parity Check", "backend": "shell" }))
            .await
            .unwrap();
        let sid = created["id"].as_str().unwrap().to_owned();

        let after_prompt = svc
            .dispatch(
                "sessions/prompt",
                json!({ "sessionId": sid, "text": "!echo hello-dsh-nsh", "mode": "steer" }),
            )
            .await
            .unwrap();
        assert!(after_prompt["items"][1]["text"]
            .as_str()
            .unwrap()
            .contains("hello-dsh-nsh"));

        for action in ["mcp/save", "schedules/run", "plugins/install", "btw/ask"] {
            let result = svc.dispatch(action, json!({"sessionId":sid})).await;
            assert!(result.is_err(), "{action} must not succeed without a host");
        }
    }
}

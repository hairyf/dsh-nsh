use crate::agents::{list_instruction_files, read_instruction_file, write_instruction_file};
use crate::channels::{test_channel, validate_channel_url};
use crate::connection::DshConnection;
use crate::migrate::{preview_all_migrations, run_migration};
use crate::remote::{
    build_share_replay,
    gateway_client::{
        ActiveGatewayTunnel, GatewayIdentity, computer_id_from_key, connect_paired_computer,
        parse_pair_link, touch_now, tunnel::IrohClient,
    },
    probe_ssh_host,
};
use crate::runtime::RuntimeSupervisor;
use crate::store::{OwedSetup, PersistedState, StateStore, mask_secret};
use crate::transcript::{TranscriptReducer, filter_trajectory_steps};
use crate::types::{
    AppSettings, ChannelProtocol, ModelCatalogEntry, ModelChannel,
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
mod diagnostics;
mod engine_update;
mod extensions;
mod feedback;
mod file_preview;
mod local_files;
mod follow;
mod foreign;
mod gateway;
mod gateway_runtime;
mod remote_account;
mod remote_stream;
mod catalog;
mod branch;
mod subagents;
mod commands;
mod git_review;
mod image_viewer;
mod host;
mod management;
mod providers;
mod markdown;
mod mobile;
mod plugin_install;
mod search;
mod skills;
mod usage;
mod workspace_import;
mod workspaces;
#[cfg(test)]
mod host_tests;

pub(crate) use plugin_install::{compatible, installed_package};
pub(crate) use plugin_install::profile::repair_profile;

pub struct DshNshService {
    pub dsh_home: PathBuf,
    pub(crate) ssh_projects: crate::ssh_workspace::project::Registry,
    pub store: StateStore,
    pub runtime: Arc<RuntimeSupervisor>,
    pub terminals: TerminalManager,
    pub auth_token: String,
    state: Mutex<PersistedState>,
    reducers: Mutex<BTreeMap<String, TranscriptReducer>>,
    connection: RwLock<Option<DshConnection>>,
    streams: Mutex<BTreeMap<String, remote_stream::Subscription>>,
    lifecycle: tokio::sync::Mutex<()>,
    mobile_switch: mobile::Switch,
    follow: Mutex<Option<follow::Follow>>,
    extensions: extensions::State,
    subagent_watches: Mutex<BTreeMap<(String, String), Option<follow::Follow>>>,
    search: search::SearchState,
    catalog: catalog::Cache,
    remote_account: remote_account::RemoteAccountState,
    workspace_import: tokio::sync::Mutex<Option<workspace_import::Plan>>,
    account_feed: account::AccountFeed,
    children: children::ChildIndex,
    gateway_process: gateway_runtime::GatewayProcess,
    iroh_client: IrohClient,
    active_gateway: Mutex<Option<ActiveGatewayTunnel>>,
    update_progress: Mutex<Value>,
    skill_imports: skills::Imports,
    plugin_install: Mutex<plugin_install::PluginInstallProgress>,
    plugin_write: tokio::sync::Mutex<()>,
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
            iroh_client: IrohClient::new(store.root()),
            store,
            runtime,
            terminals: TerminalManager::new(),
            auth_token,
            state: Mutex::new(persisted),
            reducers: Mutex::new(BTreeMap::new()),
            connection: RwLock::new(None),
            streams: Mutex::default(),
            lifecycle: tokio::sync::Mutex::new(()),
            mobile_switch: Default::default(),
            ssh_projects: Default::default(),
            follow: Mutex::default(),
            extensions: Default::default(),
            subagent_watches: Mutex::default(),
            search: Default::default(),
            catalog: Default::default(),
            remote_account: Default::default(),
            workspace_import: Default::default(),
            account_feed: Default::default(),
            children: Default::default(),
            gateway_process: Default::default(),
            active_gateway: Mutex::new(None),
            update_progress: Mutex::new(json!({"stage":"idle","percent":0})),
            skill_imports: Default::default(),
            plugin_install: Default::default(),
            plugin_write: Default::default(),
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
        if let Some(status) = self.mobile_switch.previous_status() {
            return status;
        }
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
        self.ensure_connected_locked(safe_mode).await
    }

    /// Stop a cancelled native launch under its own lifecycle guard, before
    /// a subsequent retry or a connection to another device can take over.
    pub async fn start_local_runtime(
        &self,
        safe_mode: bool,
        mut cancel: tokio::sync::oneshot::Receiver<()>,
    ) -> Result<RuntimeStatus> {
        let _guard = self.lifecycle.lock().await;
        if cancel.try_recv().is_ok() {
            return Ok(self.runtime.status());
        }
        tokio::select! {
            biased;
            _ = &mut cancel => self.stop_locked().await,
            result = self.ensure_connected_locked(safe_mode) => {
                // A stop may have arrived in the final synchronous poll.
                cancel.close();
                if cancel.try_recv().is_ok() {
                    self.stop_locked().await
                } else {
                    result
                }
            }
        }
    }

    async fn ensure_connected_locked(&self, safe_mode: bool) -> Result<RuntimeStatus> {
        let before = self.runtime.status();
        let status = self.connect_with_retry_locked(safe_mode).await?;
        if !before.connected || before.dsh_pid != status.dsh_pid {
            self.cleanup_after_start(&status);
        }
        Ok(status)
    }

    async fn connect_with_retry_locked(&self, safe_mode: bool) -> Result<RuntimeStatus> {
        let attempt = self.connect_locked(safe_mode).await;
        // A Windows host can crash just as it starts accepting logins. Retry once
        // under the same lifecycle lock, with the same profile and launch mode.
        #[cfg(windows)]
        if let Err(error) = &attempt
            && let Some(exit) = error.downcast_ref::<crate::runtime::StartupExit>()
            && exit.is_access_violation()
        {
            eprintln!("[dsh-nsh] {exit}; restarting once");
            return self.connect_locked(safe_mode).await;
        }
        attempt
    }

    async fn connect_locked(&self, safe_mode: bool) -> Result<RuntimeStatus> {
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

        let replace = self.connection.read().await.as_ref().is_none_or(|conn| {
            conn.base_url != launched.base_url || conn.launch_token != launched.launch_token
        });
        if replace {
            if before.connected && before.safe_mode == safe_mode {
                self.send_grant(json!({"id":null,"target":null})).await?;
            }
            self.install_local_connection(&launched, None).await?;
        }
        self.runtime.set_connected(true);
        let st = self.runtime.status();
        self.emit(ServerEvent::RuntimeChanged { status: st.clone() });
        Ok(st)
    }

    pub async fn stop_dsh(&self) -> Result<RuntimeStatus> {
        let _guard = self.lifecycle.lock().await;
        self.stop_locked().await
    }

    async fn stop_locked(&self) -> Result<RuntimeStatus> {
        self.active_gateway.lock().unwrap().take();
        *self.connection.write().await = None;
        self.streams.lock().unwrap().clear();
        self.catalog.clear();
        self.children.clear();
        self.account_feed.clear();
        self.reset_session_watches();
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
            "inventoryDevice": st.inventory_device,
            "channels": st.channels,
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
        let result = self.dispatch_inner(action, params).await;
        self.runtime.logs.rpc(action, result.is_ok());
        result
    }

    async fn dispatch_inner(&self, action: &str, params: Value) -> Result<Value> {
        // Historical sessions have no host. Only local history operations may address them.
        if !matches!(action, "sessions/get" | "sessions/export" | "sessions/copyReply"
            | "sessions/recap" | "sessions/tree" | "sessions/pin" | "sessions/rename"
            | "sessions/archive" | "sessions/searchArchive" | "sessions/clear" | "trajectory/query")
        {
            for key in ["sessionId", "parentSessionId", "childSessionId", "threadId"] {
                if let Some(id) = params[key].as_str()
                    && self.session_summary(id).is_ok_and(|s| s.backend != "dsh")
                {
                    bail!("session/history-only");
                }
            }
        }
        match action {
            "bootstrap" => Ok(self.bootstrap_snapshot()),
            "catalog/read" => self.read_catalog(params).await,
            "skills/list" | "skills/detail" | "skills/market" | "skills/sources" | "skills/saveSources"
            | "skills/importRepository" | "skills/importProgress" | "skills/marketDetail"
            | "skills/inventory" | "skills/removeRepository" | "skills/marketPage"
            | "skills/install" | "skills/import" | "skills/toggle" | "skills/remove" => Box::pin(self.skills(action, params)).await,
            "markdown/export" => markdown::export(self.store.root(), serde_json::from_value(params)?),
            "runtime/status" => Ok(serde_json::to_value(self.runtime_status())?),
            a if a.starts_with("runtime/logging") => self.logging_action(a, params).await,
            "runtime/environment" => crate::tools::report(&self.dsh_home, self.runtime_status()).await,
            "runtime/environmentSource" => {
                let source = serde_json::from_value::<crate::environment::InstallSource>(
                    params["installSource"].clone(),
                )?;
                Box::pin(crate::environment::apply(
                    &self.dsh_home,
                    json!({"installSource": source}),
                ))
                .await?;
                self.runtime.refresh_install_source();
                Ok(json!(true))
            }
            "runtime/environmentSave" => {
                Box::pin(crate::environment::apply(&self.dsh_home, params)).await?;
                crate::tools::report_current(&self.dsh_home, self.runtime_status()).await
            }
            "runtime/proxyTest" => {
                crate::environment::test_proxy(
                    params,
                    crate::environment::load(&self.dsh_home).install_source,
                )
                .await
            }
            "runtime/updateCheck" => self.check_engine_update().await,
            "runtime/updateApply" => self.apply_engine_update(params).await,
            "runtime/updateProgress" => Ok(self.update_progress.lock().unwrap().clone()),
            "runtime/updateUseBaseline" => self.use_engine_baseline().await,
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
            "clipboard/paste" => clipboard_images::paste().await,
            "clipboard/writeText" => clipboard_images::write_text(&params),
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
            "sessions/archive" | "sessions/delete" | "sessions/searchArchive" | "sessions/openArchiveDirectory" => self.session_archive(action, params).await,
            "sessions/search" | "sessions/searchPoll" | "sessions/searchCancel" => self.session_search(action, params).await,
            "sessions/fork" => self.branch_session(params).await,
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
            "sessions/recordFeedback" => self.record_feedback(params).await,
            "sessions/feedback" => self.message_feedback(params).await,
            "sessions/saveDraft" => self.save_draft(params),

            "approvals/respond" => self.respond_approval(params).await,
            "questions/respond" => self.respond_question(params).await,
            "goal/set" | "todos/set" | "timeline/edit" => self.control(action, params).await,
            "trajectory/query" => self.query_trajectory(params),
            "subagents/get" | "subagents/prompt" | "subagents/close" | "subagents/selectModel" => {
                self.subagent_action(action, &params).await
            }
            "jobs/list" => self.list_jobs(params),
            "jobs/kill" => self.kill_job(params).await,

            "workspaces/list" | "workspaces/create" | "workspaces/delete" => self.workspace_command(action, params).await,
            "workspaces/createProjectFolder" => self.create_project_folder(params).await,

            "folders/create" => self.create_folder(params),
            "folders/assign" => self.assign_folder(params),
            "folders/delete" => self.delete_folder(params),

            "files/list" => {
                let cwd = self.local_cwd(&params)?;
                let rel = params.get("path").and_then(Value::as_str).unwrap_or("");
                let entries = if params["includeIgnored"] == true {
                    crate::workspace::list_directory_with_options(&cwd, rel, true)?
                } else {
                    list_directory(&cwd, rel)?
                };
                Ok(serde_json::to_value(entries)?)
            }
            "files/image" => {
                let (bytes, size) = Box::pin(self.workspace_bytes(&params)).await?;
                anyhow::ensure!(size == bytes.len() as u64, "image/too-large");
                clipboard_images::image_url(&bytes)
            }
            "files/preview" | "files/download" => Box::pin(self.file_preview(params, action == "files/download")).await,
            "files/openAttachment" => Box::pin(self.open_attachment(params)).await,
            "files/import" | "files/manage" | "files/open" | "files/searchText" => Box::pin(self.local_files(action, params)).await,
            "files/read" => {
                let cwd = self.local_cwd(&params)?;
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
                let cwd = self.local_cwd(&params)?;
                let query = params.get("query").and_then(Value::as_str).unwrap_or("");
                let limit = params.get("limit").and_then(Value::as_u64).unwrap_or(50) as usize;
                Ok(serde_json::to_value(search_workspace_files(&cwd, query, limit)?)?)
            }
            "git/review" | "git/reviewStats" | "git/reviewContext" | "git/reviewStage" | "git/reviewCommit" => {
                self.git_review(action, params).await
            }
            "git/status" => {
                let cwd = self.local_cwd(&params)?;
                Ok(serde_json::to_value(git_status_info(&cwd))?)
            }
            "shell/run" => {
                let cwd = self.local_cwd(&params)?;
                let cmd = require_str(&params, "command")?;
                run_foreground_shell(&cwd, &cmd)
            }

            "terminal/shells" => Ok(serde_json::to_value(available_shells())?),
            "terminal/list" => Ok(serde_json::to_value(self.terminals.list())?),
            "terminal/create" => {
                let cwd = self.local_cwd(&params)?;
                let shell = params.get("shell").and_then(Value::as_str);
                let title = params.get("title").and_then(Value::as_str);
                let owner = params.get("owner").and_then(Value::as_str).unwrap_or("@host");
                let cols = params.get("cols").and_then(Value::as_u64).map(|v| v as u16);
                let rows = params.get("rows").and_then(Value::as_u64).map(|v| v as u16);
                let path = crate::tools::terminal_path(&self.dsh_home, &self.runtime_status())?;
                let info = self.terminals.create_with_path(&cwd, shell, title, owner, cols, rows, path)?;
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

            "agents/instructionsList" => {
                let cwd = self.local_cwd(&params)?;
                Ok(serde_json::to_value(list_instruction_files(&cwd))?)
            }
            "agents/instructionsRead" => {
                let cwd = self.local_cwd(&params)?;
                let file = require_str(&params, "file")?;
                Ok(json!({ "file": file, "content": read_instruction_file(&cwd, &file)? }))
            }
            "agents/instructionsWrite" => {
                let cwd = self.local_cwd(&params)?;
                let file = require_str(&params, "file")?;
                let content = params.get("content").and_then(Value::as_str).unwrap_or("");
                write_instruction_file(&cwd, &file, content)?;
                Ok(json!({ "ok": true }))
            }

            "providers/list" | "providers/save" | "providers/delete" | "providers/discover"
            | "providers/test" | "providers/oauthList" | "providers/oauthStart"
            | "providers/oauthPoll" | "providers/oauthAnswer" | "providers/oauthCancel"
            | "providers/oauthLogout" | "providers/oauthSave" => self.providers(action, params).await,
            "channels/list" => Ok(serde_json::to_value(self.channels())?),
            "channels/save" => self.save_channel(params),
            "channels/delete" => self.delete_channel(params),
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
            // Keep transport handshakes off the dispatch future, which also
            // runs on small mobile and debug-runtime worker stacks.
            "remote/pairComputer" => Box::pin(self.pair_computer(params)).await,
            "remote/connectComputer" => Box::pin(self.connect_computer(params)).await,
            "remote/disconnectComputer" => self.disconnect_computer().await,
            "remote/forgetComputer" => self.forget_computer(params).await,
            a if a.starts_with("account/") => self.account(a, params).await,
            a if a.starts_with("remote/gateway") => self.gateway_action(a, params).await,
            a if a.starts_with("remote/account") => Box::pin(self.remote_account(a, params)).await,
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

            "dsh/streamOpen" => self.open_stream(params).await,
            "dsh/streamRead" => self.read_stream(params).await,
            "dsh/streamClose" => {
                self.streams.lock().unwrap().remove(&require_str(&params, "id")?);
                Ok(Value::Null)
            }
            "usage/recent" => self.recent_sessions(params).await,
            "dsh/rpc" => {
                let method = require_str(&params, "method")?;
                let args = params.get("args").cloned().unwrap_or_else(|| json!({}));
                let conn = self.host_connection().await?;
                conn.rpc_call(&method, args).await
            }
            "dsh/http" => {
                let method = require_str(&params, "method")?;
                let path = require_str(&params, "path")?;
                let body = params.get("body").cloned();
                let conn = self.host_connection().await?;
                conn.http_request(&method, &path, body).await
            }

            other => self.dispatch_extension(other, params).await,
        }
    }

    async fn list_sessions(&self, params: Value) -> Result<Value> {
        let cwd = params.get("cwd").and_then(Value::as_str);
        let connection = self.connection.read().await.clone();
        if let Some(conn) = &connection {
            self.sync_host_sessions(conn).await?;
        }
        let mut list = self.state.lock().unwrap().local_sessions.clone();
        if params["archivedMetadata"] == true
            && let Some(conn) = &connection
        {
            self.archive_dates(conn, &mut list).await;
        }
        if let Some(dir) = cwd {
            list.retain(|s| s.cwd.as_deref() == Some(dir));
        }
        list.sort_by(|a, b| b.pinned.cmp(&a.pinned).then(b.updated_at.cmp(&a.updated_at)));
        Ok(serde_json::to_value(list)?)
    }

    async fn create_session(&self, params: Value) -> Result<Value> {
        let setup: Option<OwedSetup> = serde_json::from_value(params["setup"].clone())?;
        let cwd = self.resolve_cwd(&params).to_string_lossy().into_owned();
        anyhow::ensure!(params.get("backend").is_none_or(|b| b == "dsh"), "session/unsupported-backend");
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

        let mut workspace_id = params["workspaceId"].as_str().filter(|id| !id.is_empty()).map(str::to_owned)
            .or_else(|| workspaces::unique_path(&self.state.lock().unwrap().workspaces, &cwd));
        let mut cwd = cwd;
        crate::ssh_workspace::project::check_session_target(
            &cwd,
            workspace_id.as_deref(),
            &params,
            &self.state.lock().unwrap().workspaces,
        )?;
        self.ssh_projects.resolve(Some(&cwd), None)?;
        let conn = self.host_connection().await?;
        let session_id = {
            let agent_preset = params["preset"].as_str().filter(|p|!p.is_empty());
            let created = conn.create_session_in(workspace_id.as_deref(), &cwd, agent_preset).await?;
            crate::ssh_workspace::project::check_session_target(
                &cwd,
                workspace_id.as_deref(),
                &created,
                &self.state.lock().unwrap().workspaces,
            )?;
            if let Some(id) = created["workspaceId"].as_str() { workspace_id = Some(id.to_owned()); }
            if let Some(path) = created["cwd"].as_str() { cwd = path.to_owned(); }
            let id = require_str(&created, "sessionId")?;
            if let Some(p) = created["agentPreset"].as_str() {
                preset = p.to_owned();
            }
            id
        };

        let _lease = self.current_connection(&conn).await?;
        let ts = now_ms();
        let summary = SessionSummary {
            id: session_id.clone(),
            projection_values: Value::Null,
            title: title.clone(),
            cwd: Some(cwd.clone()),
            workspace_id,
            folder_id: params
                .get("folderId")
                .and_then(Value::as_str)
                .map(str::to_owned),
            parent_session_id: params
                .get("parentSessionId")
                .and_then(Value::as_str)
                .map(str::to_owned),
            backend: "dsh".into(),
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
            anyhow::ensure!(!st.local_sessions.iter().any(|s| s.id == session_id && s.backend != "dsh"), "session/id-conflict");
            st.local_sessions.retain(|s| s.id != session_id);
            st.local_sessions.insert(0, summary.clone());
            if let Some(setup) = setup {
                st.owed_setups.insert(session_id.clone(), setup);
            }
            self.store.save(&st)?;
        }
        {
            let mut reducers = self.reducers.lock().unwrap();
            let mut r = TranscriptReducer::new(&session_id);
            r.state.title = title;
            r.state.cwd = Some(cwd);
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
        anyhow::ensure!(session.backend == "dsh", "session/history-only");
        let text = if !attachments.is_empty() && params["text"] == "" {
            String::new()
        } else {
            require_str(&params, "text")?
        };

        self.prompt_host_session(session, &text, mode, &attachments, params["requestId"].as_str()).await
    }

    async fn cancel_session(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        anyhow::ensure!(self.session_summary(&sid)?.backend == "dsh", "session/history-only");
        self.host_connection().await?.cancel_session(&sid).await?;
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
        for folder in &mut st.folders {
            folder.session_ids.retain(|id| !ids.contains(id));
        }
        for id in &ids {
            st.workspace_membership.remove(id);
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
        let client = params["clientId"].as_str();
        self.answer_pending(&sid, &event_id, client, outcome, true)
            .await?;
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
        let client = params["clientId"].as_str();
        self.answer_pending(&sid, &event_id, client, outcome, false)
            .await?;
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
        self.store.save(&st)?;
        Ok(json!({ "ok": true }))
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
        let (tunnel, agents_port, winning_addr) = connect_paired_computer(
            &computer_id,
            &parsed.addresses,
            &parsed.key,
            &identity,
            &device_name,
            &platform,
            Some(&parsed.secret),
            &self.iroh_client,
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

        self.install_gateway(computer, tunnel, agents_port, None)
            .await
    }

    async fn connect_computer(&self, params: Value) -> Result<Value> {
        let _guard = self.lifecycle.lock().await;
        self.connect_computer_locked(params, None).await
    }

    async fn connect_computer_locked(&self, params: Value, ticket: Option<&str>) -> Result<Value> {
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
        if let Some(device) = id.strip_prefix("remote-") {
            return Box::pin(self.connect_account_locked(
                &json!({"deviceId":device}),
                Some(&existing.public_key),
                ticket,
            ))
            .await;
        }
        let device_name = params
            .get("deviceName")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("dsh-nsh mobile")
            .to_owned();
        let platform = std::env::consts::OS.to_owned();
        let identity = GatewayIdentity::load_or_create(self.store.root())?;

        let (tunnel, agents_port, winning_addr) = connect_paired_computer(
            &existing.id,
            &existing.addresses,
            &existing.public_key,
            &identity,
            &device_name,
            &platform,
            None,
            &self.iroh_client,
        )
        .await?;

        let mut updated = existing;
        if updated.addresses.first() != Some(&winning_addr) {
            updated.addresses.retain(|a| a != &winning_addr);
            updated.addresses.insert(0, winning_addr);
        }
        self.install_gateway(updated, tunnel, agents_port, ticket)
            .await
    }

    async fn install_gateway(
        &self,
        mut updated: PairedComputer,
        mut tunnel: ActiveGatewayTunnel,
        agents_port: u16,
        ticket: Option<&str>,
    ) -> Result<Value> {
        let (dsh_base_url, dsh_token) = tunnel.open_dsh(agents_port).await?;
        let mut conn = DshConnection::connect(&dsh_base_url, &dsh_token, true)
            .await
            .map_err(|_| anyhow!("gateway/session-login-failed"))?;
        let inventory = self
            .initial_inventory(&conn, std::time::Duration::from_secs(30))
            .await?;
        #[cfg(any(target_os = "ios", target_os = "android"))]
        let _ = self.send_grant(json!({"id":null,"target":null})).await;
        let mut current = self.connection.write().await;
        let _registry = self.search.registry.lock().await;
        updated.last_connected_at = touch_now();
        self.publish_inventory(&conn, inventory, ticket, Some(&updated))?;
        #[cfg(any(target_os = "ios", target_os = "android"))]
        self.runtime.stop()?;
        conn.use_gateway();
        self.active_gateway.lock().unwrap().replace(tunnel);
        self.catalog.refresh(conn.clone());
        *current = Some(conn);
        drop(current);
        self.streams.lock().unwrap().clear();
        self.runtime.set_connected(true);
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
        self.disconnect_gateway_locked().await
    }

    async fn disconnect_gateway_locked(&self) -> Result<Value> {
        self.active_gateway.lock().unwrap().take();
        *self.connection.write().await = None;
        self.streams.lock().unwrap().clear();
        self.catalog.clear();
        self.children.clear();
        self.account_feed.clear();
        self.reset_session_watches();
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

    pub(crate) fn remote_host(&self, id: &str) -> Option<RemoteHost> {
        self.state
            .lock()
            .unwrap()
            .remote_hosts
            .iter()
            .find(|h| h.id == id)
            .cloned()
    }

    fn probe_remote_host(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let host = self
            .remote_host(&id)
            .ok_or_else(|| anyhow!("remote host {id} not found"))?;
        let (has_dsh, fp, detail) = probe_ssh_host(&host)?;
        Ok(json!({ "ok": true, "hasDsh": has_dsh, "fingerprint": fp, "detail": detail }))
    }

    fn get_or_create_transcript(&self, sid: &str) -> TranscriptState {
        let mut reducers = self.reducers.lock().unwrap();
        reducers
            .entry(sid.to_owned())
            .or_insert_with(|| TranscriptReducer::new(sid))
            .state
            .clone()
    }

    fn local_cwd(&self, params: &Value) -> Result<PathBuf> {
        use crate::ssh_workspace::project::project_key;
        let cwd = self.resolve_cwd(params);
        anyhow::ensure!(
            project_key(&cwd.to_string_lossy()).is_none()
                && params["cwd"].as_str().and_then(project_key).is_none(),
            "ssh/remote-only: use the connected SSH workspace"
        );
        Ok(cwd)
    }

    fn resolve_cwd(&self, params: &Value) -> PathBuf {
        if let Some(id) = params["workspaceId"].as_str()
            && let Some(w) = self.state.lock().unwrap().workspaces.iter().find(|w| w.id == id)
        {
            return PathBuf::from(&w.path);
        }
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
    async fn initialize_language_only_when_no_choice_was_saved() -> Result<()> {
        let dir = tempdir()?;
        let open = || DshNshService::new(dir.path().to_path_buf(), "nsh".to_owned(), 4820);
        let svc = open()?;
        let initial = svc.settings().lang;
        assert!(["zh-CN", "en"].contains(&initial.as_str()));
        for lang in ["zh-CN", "en"] {
            svc.dispatch("settings/update", json!({ "lang": lang })).await?;
            let boot = open()?.bootstrap_snapshot();
            assert_eq!(boot["settings"]["lang"], lang);
        }
        let path = svc.store.state_path();
        let mut old: Value = serde_json::from_slice(&std::fs::read(&path)?)?;
        old["settings"].as_object_mut().unwrap().remove("lang");
        std::fs::write(path, serde_json::to_vec(&old)?)?;
        assert_eq!(open()?.settings().lang, initial);
        Ok(())
    }

    #[tokio::test]
    async fn offline_host_operations_never_fake_success() {
        let dir = tempdir().unwrap();
        let svc = DshNshService::new(dir.path().to_path_buf(), "nsh".to_owned(), 4820).unwrap();

        let boot = svc.dispatch("bootstrap", json!({})).await.unwrap();
        assert_eq!(boot["runtime"]["profile"], "nsh");
        assert_eq!(boot["runtime"]["serverPort"], 4820);
        assert!(boot.get("hive").is_none());
        for key in ["models","presets","skills"] { assert_eq!(boot[key],json!([])); }

        assert!(boot.get("backends").is_none());
        assert!(boot.get("agentChannelRoutes").is_none());
        assert!(boot["settings"].get("activeBackend").is_none());
        assert!(svc.create_session(json!({})).await.is_err());
        let sid = "missing";
        for action in ["mcp/save", "schedules/run", "plugins/install", "btw/ask"] {
            let result = svc.dispatch(action, json!({"sessionId":sid})).await;
            assert!(result.is_err(), "{action} must not succeed without a host");
        }
    }
}

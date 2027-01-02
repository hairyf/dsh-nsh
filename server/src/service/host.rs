use super::*;
use tokio::time::{Duration, Instant, timeout_at};

// The follow task owns the sender. Losing that generation retires an
// operation; it is not a failed cancel and must never trigger a steer.
pub(super) async fn wait_for_follow(
    live: &Mutex<follow::Live>,
    deadline: Instant,
    settled: impl Fn(&follow::Live) -> bool,
) -> Result<bool> {
    let mut changes = live.lock().unwrap().changes.clone();
    loop {
        {
            let state = live.lock().unwrap();
            if let Some(error) = &state.failure {
                bail!("{error}");
            }
            if settled(&state) {
                return Ok(true);
            }
        }
        match timeout_at(deadline, changes.changed()).await {
            Err(_) => return Ok(false),
            Ok(Err(_)) => {
                let state = live.lock().unwrap();
                bail!("{}", state.failure.as_deref().unwrap_or("session/follow-retired"));
            }
            Ok(Ok(())) => {}
        }
    }
}

pub(super) fn from_summary(s: &SessionSummary) -> TranscriptReducer {
    let mut r = TranscriptReducer::new(&s.id);
    r.state.backend = s.backend.clone();
    r.state.cwd = s.cwd.clone();
    r.state.title = s.title.clone();
    r.state.preset = s.preset.clone();
    r.state.permission = s.permission.clone();
    r.state.model = s.model.clone().unwrap_or_default();
    r.state.effort = s.effort.clone().unwrap_or_default();
    r
}

#[derive(Debug)]
pub(super) struct Inventory {
    pub(super) sessions: Value,
    pub(super) workspaces: Option<Value>,
}

impl DshNshService {
    pub(crate) async fn host_connection(&self) -> Result<DshConnection> {
        self.connection
            .read()
            .await
            .clone()
            .ok_or_else(|| anyhow!("runtime/not-connected: DSH is not connected"))
    }

    pub(super) fn session_summary(&self, sid: &str) -> Result<SessionSummary> {
        self.state
            .lock()
            .unwrap()
            .local_sessions
            .iter()
            .find(|s| s.id == sid)
            .cloned()
            .or_else(|| self.side_summary(sid))
            .ok_or_else(|| anyhow!("session/not-found: {sid}"))
    }

    // The connection is not ready until the initial inventory is accepted.
    // Never keep the lifecycle gate indefinitely on a silent session/list.
    pub(super) async fn initial_inventory(
        &self,
        conn: &DshConnection,
        limit: Duration,
    ) -> Result<Inventory> {
        let sessions = tokio::time::timeout(limit, conn.list_sessions())
            .await
            .map_err(|_| anyhow!("runtime/initial-inventory-timeout: session sync timed out; retry the connection"))??;
        let rows = sessions["items"]
            .as_array()
            .ok_or_else(|| anyhow!("session/list missing items"))?;
        for row in rows.iter().filter(|row| row["origin"] != "subagent") {
            require_str(row, "sessionId")?;
        }
        let workspaces =
            tokio::time::timeout(Duration::from_secs(8), search::workspace_baseline(conn))
                .await
                .ok()
                .and_then(Result::ok);
        Ok(Inventory {
            sessions,
            workspaces,
        })
    }

    pub(super) async fn current_connection(
        &self,
        conn: &DshConnection,
    ) -> Result<tokio::sync::RwLockReadGuard<'_, Option<DshConnection>>> {
        let lease = self.connection.read().await;
        anyhow::ensure!(
            lease
                .as_ref()
                .is_some_and(|current| current.same_host(conn)),
            "session/connection-retired"
        );
        Ok(lease)
    }

    // Polling must never keep the old device's read lease while the gateway is
    // unreachable. Recheck the transport before publishing either inventory.
    pub(super) async fn sync_host_sessions(&self, conn: &DshConnection) -> Result<()> {
        let refresh = self.children.begin_list();
        let remote = conn.list_sessions().await?;
        let rows = remote["items"]
            .as_array()
            .ok_or_else(|| anyhow!("session/list missing items"))?;
        let baseline = search::read_workspaces(conn).await;
        let _lease = self.current_connection(conn).await?;
        let _registry = self.search.registry.lock().await;
        self.update_search_rows(conn, &remote);
        if let Ok(baseline) = baseline {
            let _ = self.apply_workspaces(&mut self.state.lock().unwrap(), &baseline);
        }
        self.install_host_inventory(refresh, rows)
    }

    pub(super) fn install_host_inventory(&self, refresh: children::Refresh, rows: &[Value]) -> Result<()> {
        let device = self
            .active_gateway
            .lock()
            .unwrap()
            .as_ref()
            .map(|gateway| gateway.computer_id.clone());
        self.install_device_inventory(
            Some(refresh),
            rows,
            device.as_deref().unwrap_or("local"),
            None,
            None,
        )
    }

    pub(super) fn install_device_inventory(
        &self,
        refresh: Option<children::Refresh>,
        rows: &[Value],
        device: &str,
        computer: Option<&PairedComputer>,
        baseline: Option<&Value>,
    ) -> Result<()> {
        // Keep the parent catalogs and the children's own projections, but
        // never put subagents in the sidebar or persisted roots.
        let mut current = self.state.lock().unwrap();
        // Stage switches against a private copy, so a failed save or malformed
        // inventory leaves the previous device and concurrent edits intact.
        let mut staged = refresh.is_none().then(|| current.clone());
        let st = staged.as_mut().unwrap_or(&mut current);
        let mut host = BTreeMap::new();
        let mut sides = BTreeMap::new();
        let same_device = st.inventory_device.as_deref() == Some(device)
            || (st.inventory_device.is_none()
                && device == "local"
                && !cfg!(any(target_os = "android", target_os = "ios")));
        if !same_device && refresh.is_none() {
            st.workspaces.clear();
            st.workspace_membership.clear();
            st.archived_sessions.clear();
        }
        if let Some(snapshot) = baseline {
            let _ = self.apply_workspaces(st, snapshot);
        }
        let previous: BTreeMap<_, _> = st
            .local_sessions
            .iter()
            .map(|s| (s.id.as_str(), s))
            .collect();
        for row in rows {
            if row["origin"] == "subagent" {
                continue;
            }
            let id = require_str(row, "sessionId")?;
            let old = previous.get(id.as_str()).copied();
            // Never replace a historical session with a host row sharing its ID.
            if old.is_some_and(|s| s.backend != "dsh") {
                continue;
            }
            let old = old.filter(|_| same_device);
            let values = &row["projections"]["values"];
            let model = &values["modelSelection"];
            let selection = if model["next"].is_object() {
                &model["next"]
            } else {
                &model["lastUsed"]
            };
            let pending = &row["pendingInteraction"];
            let state = match pending["kind"].as_str().or_else(|| pending.as_str()) {
                Some("approval") => SessionStateKind::WaitingApproval,
                Some("question" | "plan-review") => SessionStateKind::WaitingQuestion,
                _ if pending == true => SessionStateKind::WaitingQuestion,
                _ if row["running"] == true => SessionStateKind::Running,
                _ if row["completionFailed"] == true => SessionStateKind::Error,
                _ => SessionStateKind::Idle,
            };
            let updated = row["updatedAt"].as_u64().unwrap_or(0);
            let recent_time = |key: &str| values[key].as_u64().unwrap_or(0)
                .max(row["projectionValues"][key].as_u64().unwrap_or(0));
            let started = recent_time("dshRecentTurnStartedAt");
            let updated_at = if matches!(state, SessionStateKind::Idle | SessionStateKind::Error) {
                updated.max(recent_time("dshRecentLastTurnAt"))
            } else if started > 0 { started } else { updated };
            let cwd = row["cwd"].as_str().map(str::to_owned);
            let workspace_id = row["workspaceId"].as_str().map(str::to_owned)
                .or_else(|| st.workspace_membership.get(&id).cloned())
                .or_else(|| workspaces::unique_path(&st.workspaces, cwd.as_deref()?));
            let summary = SessionSummary {
                id: id.clone(),
                projection_values: crate::inject::session::projection_values(row),
                title: values["title"]
                    .as_str()
                    .or_else(|| row["projectionValues"]["title"].as_str())
                    .map(str::to_owned)
                    .or_else(|| st.session_titles.get(&id).filter(|_| same_device).cloned())
                    .or_else(|| old.map(|s| s.title.clone()))
                    .unwrap_or_else(|| "New Session".into()),
                cwd,
                workspace_id,
                folder_id: old.and_then(|s| s.folder_id.clone()),
                parent_session_id: row["parentSessionId"].as_str().map(str::to_owned),
                backend: "dsh".into(),
                model: selection["model"].as_str().map(str::to_owned),
                effort: selection["reasoningEffort"].as_str().map(str::to_owned),
                permission: values["permissions"]["currentValue"]
                    .as_str()
                    .unwrap_or(&st.settings.default_permission)
                    .to_owned(),
                preset: values["agentPreset"]
                    .as_str()
                    .unwrap_or(&st.settings.default_preset)
                    .to_owned(),
                state,
                unread: old.is_some_and(|s| s.unread),
                pinned: st.pinned_sessions.contains(&id),
                archived: st.archived_sessions.contains(&id),
                message_count: old.map_or(0, |s| s.message_count),
                updated_at,
                created_at: old.map_or(updated, |s| s.created_at),
                preview: old.map(|s| s.preview.clone()).unwrap_or_default(),
                held_by_pid: None,
            };
            if row["origin"] == "side" || st.side_session_ids.contains(&id) {
                sides.insert(id, summary);
            } else {
                host.insert(id, summary);
            }
        }
        // Replace the DSH cache only after the complete authoritative list decoded.
        if let Some(refresh) = refresh
            && !refresh.commit(children::Lineage::from_rows(rows))
        {
            return Ok(());
        }
        st.inventory_device = Some(device.to_owned());
        if let Some(computer) = computer {
            st.paired_computers.retain(|c| c.id != computer.id);
            st.paired_computers.insert(0, computer.clone());
        }
        st.local_sessions
            .retain(|s| s.backend != "dsh");
        st.local_sessions.extend(host.into_values());
        st.local_sessions.sort_by(|a, b| {
            b.pinned
                .cmp(&a.pinned)
                .then(b.updated_at.cmp(&a.updated_at))
        });
        self.store.save(st)?;
        if let Some(next) = staged {
            *current = next;
            self.children.clear();
            self.children
                .begin_list()
                .commit(children::Lineage::from_rows(rows));
        }
        self.update_side_inventory(sides);
        Ok(())
    }

    pub(super) async fn load_session(&self, sid: &str) -> Result<Value> {
        let s = match self.session_summary(sid) {
            Ok(found) => found,
            Err(_) => {
                let conn = self.host_connection().await?;
                let _ = self.sync_host_sessions(&conn).await;
                let _lease = self.current_connection(&conn).await?;
                match self.session_summary(sid) {
                    Ok(found) => found,
                    Err(_) => {
                        let now = now_ms();
                        let fallback = {
                            let mut st = self.state.lock().unwrap();
                            let s = SessionSummary {
                                id: sid.to_owned(),
                                projection_values: Value::Null,
                                title: st
                                    .session_titles
                                    .get(sid)
                                    .cloned()
                                    .unwrap_or_else(|| "New Session".into()),
                                cwd: None,
                                workspace_id: None,
                                folder_id: None,
                                parent_session_id: None,
                                backend: "dsh".into(),
                                model: None,
                                effort: None,
                                permission: st.settings.default_permission.clone(),
                                preset: st.settings.default_preset.clone(),
                                state: SessionStateKind::Idle,
                                unread: false,
                                pinned: st.pinned_sessions.contains(sid),
                                archived: st.archived_sessions.contains(sid),
                                message_count: 0,
                                updated_at: now,
                                created_at: now,
                                preview: String::new(),
                                held_by_pid: None,
                            };
                            if !st.local_sessions.iter().any(|x| x.id == sid) {
                                st.local_sessions.insert(0, s.clone());
                            }
                            s
                        };
                        fallback
                    }
                }
            }
        };
        let reducer = if s.backend == "dsh" {
            let conn = self.host_connection().await?;
            let live = self.watch_session(conn, &s);
            let view = live.lock().unwrap();
            if let Some(error) = &view.failure {
                bail!("{error}");
            }
            if !view.ready {
                bail!("session/snapshot-pending");
            }
            view.current()
        } else {
            let mut reducers = self.reducers.lock().unwrap();
            reducers
                .entry(sid.to_owned())
                .or_insert_with(|| from_summary(&s))
                .clone()
        };
        let value = serde_json::to_value(reducer.clone().visible())?;
        self.reducers
            .lock()
            .unwrap()
            .insert(sid.to_owned(), reducer);
        Ok(value)
    }

    pub(super) fn check_follow(&self, live: &Arc<Mutex<follow::Live>>) -> Result<()> {
        let sid = live.lock().unwrap().reducer.state.session_id.clone();
        if !self.session_watch(&sid).is_some_and(|current| Arc::ptr_eq(live, &current)) {
            bail!("session/follow-retired");
        }
        let view = live.lock().unwrap();
        if let Some(error) = &view.failure {
            bail!("{error}");
        }
        if !view.ready {
            bail!("session/snapshot-pending");
        }
        Ok(())
    }

    pub(super) async fn prompt_host_session(
        &self,
        s: SessionSummary,
        text: &str,
        mode: &str,
        attachments: &[Value],
        request_id: Option<&str>,
    ) -> Result<Value> {
        if !matches!(mode, "now" | "queue" | "steer" | "interrupt") {
            bail!("invalid prompt mode: {mode}");
        }
        let conn = self.host_connection().await?;
        let sid = &s.id;
        let binding = {
            let state = self.state.lock().unwrap();
            let workspace = state
                .workspaces
                .iter()
                .find(|w| Some(&w.id) == s.workspace_id.as_ref());
            self.ssh_projects
                .resolve(s.cwd.as_deref(), workspace.map(|w| w.path.as_str()))?
        };
        let live = self.watch_session(conn.clone(), &s);
        // A delayed setup must never reattach this session after the user switches away.
        self.apply_owed_setup(sid).await?;
        let deadline = Instant::now() + Duration::from_secs(10);
        if mode != "interrupt" && !wait_for_follow(&live, deadline, |v| v.ready).await? {
            bail!("session/snapshot-pending");
        }
        self.check_follow(&live)?;
        let request = request_id.map(str::to_owned).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let (effective, last_end) = {
            let mut view = live.lock().unwrap();
            let effective = match (view.reducer.state.running, mode) {
                (false, _) => "now",
                (true, "now") => "steer",
                (true, other) => other,
            };
            if !view.inbox.begin(QueuedMessage {
                id: request.clone(), request_id: request.clone(), inbox_id: None,
                text: text.into(), mode: effective.into(), created_at: now_ms(), slot: None,
                attachments: attachments.to_vec(), source_kind: "user".into(),
                failed: false, failure_seq: None,
            })? {
                return Ok(serde_json::to_value(view.current().visible())?);
            }
            self.emit(ServerEvent::TranscriptUpdated { transcript: view.current().visible() });
            (effective, view.last_end)
        };
        let result = async {
            let mut wire = if effective == "steer" { "steer" } else { "queue" };
            if effective == "interrupt" {
                let deadline = Instant::now() + Duration::from_secs(10);
                let stopped = conn.cancel_session(sid).await;
                self.check_follow(&live)?;
                match stopped {
                    Ok(_) => {
                        // An accepted stop can still return the unread input to
                        // the inbox. Wait for that turn, even if another starts.
                        wait_for_follow(&live, deadline, |v| {
                            !v.reducer.state.running || v.last_end != last_end
                        }).await?;
                    }
                    Err(error) => {
                        wire = "steer";
                        let mut view = live.lock().unwrap();
                        view.inbox.steer(&request);
                        view.reducer.state.turn_error = Some(format!("{error}; sending as steer"));
                        self.emit(ServerEvent::TranscriptUpdated { transcript: view.current().visible() });
                    }
                }
            }
            self.check_follow(&live)?;
            if let Some(project) = &binding {
                crate::ssh_workspace::project::Project::bind(project, &conn, sid).await?;
                self.check_follow(&live)?;
            }
            conn.prompt_session(sid, &request, text, wire, attachments)
                .await
                .map_err(|error| {
                    if error
                        .downcast_ref::<reqwest::Error>()
                        .is_some_and(|e| !e.is_builder())
                        || (!attachments.is_empty()
                            && error
                                .to_string()
                                .starts_with("DSH RPC session/prompt RESPONSE_TOO_LARGE:"))
                    {
                        anyhow!("session/outcome-unknown: {error}")
                    } else {
                        error
                    }
                })
        }
        .await;
        let mut view = live.lock().unwrap();
        let delivered = view.inbox.finish(&request, result);
        let transcript = view.current().visible();
        self.emit(ServerEvent::TranscriptUpdated { transcript: transcript.clone() });
        delivered?;
        Ok(serde_json::to_value(transcript)?)
    }

    pub(super) async fn update_host_queue(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let op = require_str(&params, "op")?;
        let conn = self.host_connection().await?;
        let live = self
            .session_watch(&sid)
            .ok_or_else(|| anyhow!("session/not-following"))?;
        self.check_follow(&live)?;
        let mut rows = live.lock().unwrap().inbox.placed();
        if op == "resume" {
            anyhow::ensure!(
                !live.lock().unwrap().reducer.state.running,
                "session/running"
            );
            anyhow::ensure!(
                rows.iter()
                    .any(|row| row.inbox_id.is_some() && row.source_kind == "user"),
                "session/queue-empty"
            );
            let receipt = conn
                .rpc_call("session/resumeQueue", json!({"request":{"sessionId":sid}}))
                .await?;
            anyhow::ensure!(receipt["accepted"] == true, "session/resume-rejected");
            self.check_follow(&live)?;
            return Ok(serde_json::to_value(live.lock().unwrap().inbox.placed())?);
        }
        if op == "retry" {
            let id = require_str(&params, "id")?;
            let row = rows
                .into_iter()
                .find(|q| q.id == id && q.failed && q.source_kind == "user" && q.inbox_id.is_none())
                .ok_or_else(|| anyhow!("session/queue-item-not-found"))?;
            // Reuse the original receipt. A lost acknowledgement must never create
            // a second message or send a later draft in its place.
            self.check_follow(&live)?;
            let result = self
                .prompt_host_session(
                    self.session_summary(&sid)?,
                    &row.text,
                    "queue",
                    &row.attachments,
                    Some(&row.request_id),
                )
                .await;
            let mut view = live.lock().unwrap();
            if let Err(error) = result {
                view.inbox.restore_failed(row);
                self.emit(ServerEvent::TranscriptUpdated {
                    transcript: view.current().visible(),
                });
                return Err(error);
            }
            return Ok(serde_json::to_value(view.inbox.placed())?);
        }
        let action = match op.as_str() {
            "remove" | "clear" => json!({"kind":"remove"}),
            "steer" => json!({"kind":"steer"}),
            "edit" => json!({"kind":"edit","content":[{"type":"text","text":require_str(&params,"text")?}]}),
            _ => bail!("unsupported queue op: {op}"),
        };
        if op == "clear" {
            rows.retain(|q| q.inbox_id.is_some() && q.source_kind != "tool-jobs");
        } else {
            let id = require_str(&params, "id")?;
            rows.retain(|q| q.id == id && q.source_kind == "user");
            if rows.is_empty() {
                bail!("session/queue-item-not-found");
            }
        }
        for q in rows {
            self.check_follow(&live)?;
            let recall = op == "remove" && params.get("expected").is_some();
            if recall {
                let expected = &params["expected"];
                anyhow::ensure!(
                    q.inbox_id.is_some()
                        && expected["requestId"] == q.request_id
                        && expected["text"] == q.text
                        && expected["attachments"].as_array() == Some(&q.attachments),
                    "session/queue-item-changed"
                );
            }
            if op == "remove" && q.failed && q.inbox_id.is_none() {
                let mut view = live.lock().unwrap();
                view.inbox.dismiss_failed(&q.request_id);
                self.emit(ServerEvent::TranscriptUpdated {
                    transcript: view.current().visible(),
                });
                continue;
            }
            // The Host replaces all content and accepts only text for edits.
            if op == "edit" {
                anyhow::ensure!(
                    q.attachments.is_empty(),
                    "session/queue-edit-has-attachments"
                );
            }
            let item = q.inbox_id.ok_or_else(|| anyhow!("session/queue-item-not-found"))?;
            conn.rpc_call("session/updateQueue", json!({"request":{
                "sessionId":sid, "itemId":item, "action":action
            }})).await?;
            // An acknowledged withdrawal belongs to the original conversation
            // even if navigation retired its follow during the RPC.
            if !recall {
                self.check_follow(&live)?;
            }
            if action["kind"] == "remove" {
                live.lock().unwrap().inbox.forget(&q.request_id);
            }
        }
        // Only the follow splice can change the Host slot or its contents.
        Ok(serde_json::to_value(live.lock().unwrap().inbox.placed())?)
    }

    pub(super) async fn answer_pending(
        &self,
        sid: &str,
        event: &str,
        expected_client: Option<&str>,
        outcome: Value,
        approval: bool,
    ) -> Result<()> {
        let conn = self.host_connection().await?;
        let live = self.session_watch(&sid)
            .ok_or_else(|| anyhow!("no active session follow"))?;
        let client_id = {
            let view = live.lock().unwrap();
            let tr = &view.reducer.state;
            if approval {
                tr.approvals
                    .iter()
                    .find(|a| a.event_id == event)
                    .map(|a| a.client_id.clone())
            } else {
                tr.questions
                    .iter()
                    .find(|q| q.event_id == event)
                    .map(|q| q.client_id.clone())
            }
            .ok_or_else(|| anyhow!("interaction is no longer pending"))?
        };
        if expected_client.is_some_and(|expected| expected != client_id) {
            bail!("interaction is no longer pending");
        }
        self.check_follow(&live)?;
        conn.answer_waterfall(&client_id, event, outcome).await?;
        self.check_follow(&live)?;
        let mut view = live.lock().unwrap();
        if approval {
            view.reducer.resolve_approval(event);
        } else {
            view.reducer.resolve_question(event);
        }
        self.emit(ServerEvent::TranscriptUpdated {
            transcript: view.current().visible(),
        });
        Ok(())
    }
}

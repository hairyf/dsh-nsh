use super::*;
use crate::transcript::human_prompt;
use crate::types::{ApprovalRequest, UserQuestionRequest};
use std::collections::BTreeSet;
use tokio::sync::watch;
use tokio::time::{Duration, Instant, timeout_at};

pub(super) struct Follow {
    pub sid: String,
    pub live: Arc<Mutex<Live>>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Follow {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub(super) struct Live {
    pub reducer: TranscriptReducer,
    pub(super) children: children::ChildIndex,
    pub feedback_loaded: Arc<tokio::sync::Mutex<bool>>,
    pub ready: bool,
    pub failure: Option<String>,
    pub changes: watch::Receiver<()>,
    pub last_end: Option<u64>,
    pub inbox: Inbox,
    revision: Option<u64>,
    failure_reported: bool,
}

#[derive(Default)]
pub(super) struct Inbox {
    // Keep engine notes in the underlying slots: splice indices include them.
    slots: [Vec<QueuedMessage>; 2],
    cursor: u64,
    local: Vec<QueuedMessage>,
    claimed: BTreeMap<String, u64>,
    delivering: BTreeSet<String>,
    echoed: BTreeSet<String>,
}

const TARGETS: [&str; 2] = ["next-step", "next-turn"];
const ECHO_TIMEOUT_MS: u64 = 30_000;

fn queued(message: &Value, target: &str) -> Result<QueuedMessage> {
    let id = require_str(message, "id")?;
    // Keep an opaque slot for synthetic entries so subsequent Host splices
    // still use their original indices. Never retain their body or RPC id.
    let human = human_prompt(message);
    let parts = human.and_then(|m| m["content"].as_array()).into_iter().flatten();
    Ok(QueuedMessage {
        request_id: human.and_then(|m| m["source"]["rpcId"].as_str()).unwrap_or(&id).to_owned(),
        inbox_id: Some(id.clone()),
        id,
        slot: Some(target.into()),
        mode: if target == "next-step" { "steer" } else { "queue" }.into(),
        source_kind: if human.is_some() { "user" } else { "injected" }.into(),
        text: parts.clone().filter(|p| p["type"] == "text")
            .filter_map(|p| p["text"].as_str()).collect(),
        attachments: parts.filter(|p| p["type"] != "text").cloned().collect(),
        created_at: now_ms(),
        failed: false,
        failure_seq: None,
    })
}

impl Inbox {
    pub(super) fn steering_from(&self, id: &str) -> Vec<String> {
        self.slots[0].iter()
            .filter(|row| row.source_kind == "user")
            .skip_while(|row| row.id != id)
            .map(|row| row.id.clone())
            .collect()
    }

    fn held(&self, id: &str) -> Option<&QueuedMessage> {
        self.slots.iter().flatten().find(|q| q.source_kind == "user" && q.request_id == id)
    }

    pub fn placed(&self) -> Vec<QueuedMessage> {
        // Follow order is authoritative, including messages from another device and
        // edits or steers applied after this client first submitted the prompt.
        let mut result: Vec<_> = self
            .local
            .iter()
            .filter(|row| self.held(&row.request_id).is_none())
            .cloned()
            .collect();
        result.extend(
            self.slots
                .iter()
                .flatten()
                .filter(|row| row.source_kind == "user")
                .cloned(),
        );
        result
    }

    pub fn begin(&mut self, prompt: QueuedMessage) -> Result<bool> {
        let id = &prompt.request_id;
        if self.echoed.contains(id) || self.held(id).is_some() || self.claimed.contains_key(id) {
            return Ok(false);
        }
        if !self.delivering.insert(id.clone()) {
            bail!("session/prompt-in-flight");
        }
        self.local.retain(|p| p.request_id != *id);
        self.local.push(prompt);
        Ok(true)
    }

    pub fn finish(&mut self, id: &str, result: Result<Value>) -> Result<()> {
        self.delivering.remove(id);
        // Admission can beat a lost RPC response. An echo, withdrawal or
        // successful no-echo completion already removed the pending row.
        if let Err(error) = result && self.held(id).is_none() && !self.claimed.contains_key(id)
            && self.local.iter().any(|p| p.request_id == id && !p.failed) {
            self.local.retain(|p| p.request_id != id);
            return Err(error);
        }
        Ok(())
    }

    // An accepted RPC can lose its splice and user echo on a half-open mux.
    // Reconcile with a fresh snapshot once, without replaying the prompt.
    fn missing_echo(&self, now: u64) -> bool {
        self.delivering.is_empty()
            && self.local.iter().any(|p| {
                !p.failed
                    && now.saturating_sub(p.created_at) >= ECHO_TIMEOUT_MS
                    && self.held(&p.request_id).is_none()
                    && !self.claimed.contains_key(&p.request_id)
            })
    }

    pub(super) fn restore_failed(&mut self, row: QueuedMessage) {
        let id = &row.request_id;
        if !self.echoed.contains(id)
            && self.held(id).is_none()
            && !self.claimed.contains_key(id)
            && !self.local.iter().any(|q| q.request_id == *id)
        {
            self.local.push(row);
        }
    }

    pub(super) fn dismiss_failed(&mut self, id: &str) {
        self.local.retain(|q| !q.failed || q.request_id != id);
    }

    pub fn forget(&mut self, id: &str) {
        self.claimed.remove(id);
        self.local.retain(|p| p.request_id != id);
    }

    pub fn steer(&mut self, id: &str) {
        if let Some(p) = self.local.iter_mut().find(|p| p.request_id == id) {
            p.mode = "steer".into();
        }
    }

    fn restored(&mut self) {
        for q in self.slots.iter().flatten().filter(|q| q.source_kind == "user") {
            self.claimed.remove(&q.request_id);
            if let Some(p) = self.local.iter_mut().find(|p| p.request_id == q.request_id) {
                // Keep the upload receipts for a retry, but never restore stale
                // text if an edited prompt is later interrupted.
                p.text.clone_from(&q.text);
                p.mode.clone_from(&q.mode);
                p.failed = false;
                p.failure_seq = None;
            }
        }
    }

    fn splice(&mut self, seq: u64, data: &Value) -> Result<()> {
        let Some(index) = TARGETS.iter().position(|t| data["target"] == *t) else {
            return Ok(());
        };
        let inserted = data["inserted"].as_array().into_iter().flatten()
            .map(|m| queued(m, TARGETS[index])).collect::<Result<Vec<_>>>()?;
        let slot = &mut self.slots[index];
        let start = (data["start"].as_u64().unwrap_or_default() as usize).min(slot.len());
        let count = data["removedCount"].as_u64().unwrap_or_default() as usize;
        let end = start.saturating_add(count).min(slot.len());
        let removed = slot.splice(start..end, inserted).collect::<Vec<_>>();
        for q in removed.into_iter().filter(|q| q.source_kind == "user") {
            let id = q.request_id;
            if self.held(&id).is_some() || !self.local.iter().any(|p| p.request_id == id) {
                continue;
            }
            if data["outcome"] == "canceled" {
                self.forget(&id);
            } else {
                self.claimed.insert(id, seq);
            }
        }
        self.restored();
        Ok(())
    }

    fn settle(&mut self, seq: u64, reason: &Value) {
        let recover = matches!(reason["kind"].as_str(), Some("error" | "aborted" | "interrupted"));
        self.local.retain_mut(|p| {
            if self.claimed.get(&p.request_id).is_none_or(|at| *at >= seq) {
                return true;
            }
            self.claimed.remove(&p.request_id);
            if recover {
                p.failed = true;
                p.failure_seq = Some(seq);
            }
            recover
        });
    }

    fn snapshot(&mut self, baseline: &Value, records: &[&Value], cursor: u64) -> Result<()> {
        // A bounded replacement can omit unrelated inserts. Replay only our
        // positions, without clamping a Host index to the old slot's length.
        let mut withdrawn = BTreeSet::new();
        for p in &self.local {
            let id = &p.request_id;
            let mut position = self.slots.iter().enumerate().find_map(|(slot, prompts)| {
                prompts.iter().position(|q| q.source_kind == "user" && q.request_id == *id).map(|i| (TARGETS[slot], i))
            });
            for event in records {
                let seq = event["seq"].as_u64().unwrap_or_default();
                if seq <= self.cursor || event["type"] != "agent/inbox/spliced" {
                    continue;
                }
                let data = &event["data"];
                let Some(target) = data["target"].as_str() else { continue };
                let start = data["start"].as_u64().unwrap_or_default() as usize;
                let count = data["removedCount"].as_u64().unwrap_or_default() as usize;
                let inserted = data["inserted"].as_array().map(Vec::as_slice).unwrap_or_default();
                if let Some((slot, i)) = position && slot == target && i >= start {
                    if i - start < count {
                        position = None;
                        if data["outcome"] == "canceled" {
                            self.claimed.remove(id);
                            withdrawn.insert(id.clone());
                        } else {
                            self.claimed.insert(id.clone(), seq);
                        }
                    } else {
                        position = Some((slot, (i - count).saturating_add(inserted.len())));
                    }
                }
                if let Some(i) = inserted.iter().position(|m| human_prompt(m).is_some_and(|m| m["source"]["rpcId"] == *id)) {
                    position = Some((target, start.saturating_add(i)));
                    self.claimed.remove(id);
                    withdrawn.remove(id);
                }
            }
        }
        for (index, target) in TARGETS.iter().enumerate() {
            self.slots[index] = baseline[*target].as_array().into_iter().flatten()
                .map(|m| queued(m, target)).collect::<Result<_>>()?;
        }
        self.restored();
        for id in withdrawn {
            if self.held(&id).is_none() {
                self.forget(&id);
            }
        }
        for event in records {
            if event["type"] == "turn/end" {
                self.settle(event["seq"].as_u64().unwrap_or_default(), &event["data"]["reason"]);
            }
        }
        if self.delivering.is_empty() {
            let now = now_ms();
            for p in &mut self.local {
                if !baseline.is_object() && now.saturating_sub(p.created_at) < ECHO_TIMEOUT_MS {
                    continue;
                }
                if !p.failed && !self.claimed.contains_key(&p.request_id)
                    && !self.slots.iter().flatten().any(|q| q.source_kind == "user" && q.request_id == p.request_id) {
                    p.failed = true;
                    p.failure_seq = Some(cursor);
                }
            }
        }
        self.cursor = cursor;
        Ok(())
    }
}

impl DshNshService {
    pub(super) fn reset_session_watches(&self) {
        self.follow.lock().unwrap().take();
        self.extensions.reset_watches();
        self.reset_side_sessions();
        self.subagent_watches.lock().unwrap().clear();
    }

    pub(super) fn session_watch(&self, sid: &str) -> Option<Arc<Mutex<Live>>> {
        let side = self.side_watch(sid);
        let slot = side.as_deref().unwrap_or(&self.follow).lock().unwrap();
        slot.as_ref()
            .filter(|f| f.sid == sid)
            .map(|f| f.live.clone())
    }

    pub(super) fn watch_session(
        &self,
        conn: DshConnection,
        s: &SessionSummary,
    ) -> Arc<Mutex<Live>> {
        let side = self.side_watch(&s.id);
        let mut slot = side.as_deref().unwrap_or(&self.follow).lock().unwrap();
        self.watch_address(conn, &mut slot, host::from_summary(s), json!({"kind":"session","sessionId":s.id}))
    }

    pub(super) fn watch_address(
        &self,
        conn: DshConnection,
        slot: &mut Option<Follow>,
        mut reducer: TranscriptReducer,
        address: Value,
    ) -> Arc<Mutex<Live>> {
        let sid = reducer.state.session_id.clone();
        let previous = slot.as_ref().filter(|f| f.sid == sid);
        if let Some(f) = previous && !f.task.is_finished() {
            let mut old = f.live.lock().unwrap();
            if !old.ready || !old.inbox.missing_echo(now_ms()) {
                return f.live.clone();
            }
            old.ready = false;
            old.failure_reported = true;
        }
        let (changed, changes) = watch::channel(());

        let mut inbox = Inbox::default();
        if let Some(f) = previous {
            let mut old = f.live.lock().unwrap();
            // Expose a lost follow to polling clients before opening a new
            // one. Don't move evidence out from under a pending RPC response.
            if !old.failure_reported || !old.inbox.delivering.is_empty() {
                old.failure_reported = true;
                return f.live.clone();
            }
            // A replacement snapshot can contain the only evidence of a claim.
            inbox = std::mem::take(&mut old.inbox);
            reducer.hidden_rows = old.reducer.hidden_rows;
        }
        let live = Arc::new(Mutex::new(Live {
            reducer,
            children: self.children.clone(),
            feedback_loaded: Default::default(),
            ready: false,
            failure: None,
            failure_reported: false,
            changes,
            last_end: None,
            inbox,
            revision: None,
        }));
        let target = live.clone();
        let tx = self.events_tx.clone();
        let id = sid.clone();
        let logs = self.runtime.logs.clone();
        let task = tokio::spawn(async move {
            if let Err(error) = follow(&conn, &sid, &address, &target, &tx, &changed, &logs).await {
                logs.record(crate::diagnostics::Event::FollowFailed);
                let mut state = target.lock().unwrap();
                state.failure = Some(error.to_string());
                state.ready = false;
                if state
                    .failure
                    .as_deref()
                    .is_some_and(|e| e.starts_with("session/follow disconnected:"))
                {
                    return;
                }
                let mut transcript = state.current().visible();
                transcript.turn_error = state.failure.clone();
                let _ = tx.send(ServerEvent::TranscriptUpdated { transcript });
            }
        });
        *slot = Some(Follow {
            sid: id,
            live: live.clone(),
            task,
        });
        live
    }
}

fn jobs(sid: &str, value: &Value) -> Vec<crate::types::BackgroundJob> {
    value["jobs"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| {
            if row["attached"] == true {
                return None;
            }
            let id = row["id"].as_str()?;
            let started_at = row["startedAt"].as_u64().unwrap_or_default();
            Some(crate::types::BackgroundJob {
                description: row["description"].as_str().map(str::to_owned),
                id: id.into(),
                session_id: sid.into(),
                command: row["label"].as_str().unwrap_or(id).into(),
                status: row["status"].as_str().unwrap_or("running").into(),
                exit_code: row["exitCode"].as_i64().and_then(|c| c.try_into().ok()),
                started_at,
                duration_ms: row["finishedAt"]
                    .as_u64()
                    .unwrap_or_default()
                    .saturating_sub(started_at),
                output_tail: String::new(),
                progress: row["progress"].as_str().map(str::to_owned),
                detail: row["detail"].as_str().map(str::to_owned),
                kind: row["kind"].as_str().unwrap_or("bash").into(),
                output_bytes: row["output"]["total"].as_u64().unwrap_or_default(),
            })
        })
        .collect()
}

async fn follow(
    conn: &DshConnection,
    sid: &str,
    address: &Value,
    live: &Arc<Mutex<Live>>,
    events: &broadcast::Sender<ServerEvent>,
    changed: &watch::Sender<()>,
    logs: &crate::diagnostics::Logs,
) -> Result<()> {
    let mut loading = match &conn.gateway {
        Some(traffic) => Some(traffic.snapshots.read().await),
        None => None,
    };
    let deadline = Instant::now() + Duration::from_secs(if loading.is_some() { 30 } else { 10 });
    // Only retry before the first snapshot. Once live, retiring this generation
    // must still invalidate pending operations, not replay them on a new socket.
    for (limit, minimum, turns) in [(500, 50, 2), (50, 10, 1), (5, 1, 1)] {
        let (tx, mut rx, reason) = timeout_at(deadline, conn.open_mux_report(true)).await??;
        let host_id = uuid::Uuid::new_v4().to_string();
        let stream_id = uuid::Uuid::new_v4().to_string();
        let stats_id = uuid::Uuid::new_v4().to_string();
        let mut following = false;
        let mut stats_seq = 0;
        let mut pending_stats = None;
        let jobs_id = uuid::Uuid::new_v4().to_string();
        let mut client = String::new();
        let mut ready = false;
        tx.send(
            json!({"type":"open", "streamId":host_id, "endpoint":"$events", "payload":{"args":{}}}),
        )?;
        loop {
            let frame = if ready { rx.recv().await } else { timeout_at(deadline, rx.recv()).await? };
            let Some(frame) = frame else {
                let cause = reason.await.unwrap_or_else(|_| "reader stopped".into());
                if !ready && limit > 5 {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    break;
                }
                bail!("session/follow disconnected: {cause}");
            };
            // An optional jobs stream ending must not retire the transcript.
            if frame.stream_id == jobs_id && frame.kind != "item" {
                let mut state=live.lock().unwrap();
                state.reducer.state.jobs.clear();
                state.reducer.state.jobs_error=Some(frame.error.as_ref().and_then(|e|e["code"].as_str()).unwrap_or("job/list ended").into());
                changed.send_replace(());
                if ready && events.receiver_count() > 0 {
                    let _ = events.send(ServerEvent::TranscriptUpdated { transcript: state.current().visible() });
                }
                continue;
            }
            if frame.stream_id == stats_id && frame.kind != "item" && following {
                continue;
            }
            if frame.kind != "item" && frame.stream_id != stats_id {
                let error = frame.error.unwrap_or_default();
                bail!(
                    "{}: {}",
                    error["code"].as_str().unwrap_or("session/follow"),
                    error["message"].as_str().unwrap_or("stream ended")
                );
            }
            let v = frame.value.unwrap_or_default();
            if frame.stream_id == host_id && v["type"] == "ready" {
                client = require_str(&v, "clientId")?;
                // Subscribe before the snapshot so a step closing during load cannot be missed.
                tx.send(json!({"type":"open","streamId":stats_id,"endpoint":"session/observeProjections",
                    "payload":{"args":{"request":{"sessionId":sid}}}}))?;
                continue;
            }
            if frame.stream_id == stats_id
                && !following
                && (v["type"] == "ready" || frame.kind != "item")
            {
                following = true;
                tx.send(json!({"type":"open","streamId":stream_id,"endpoint":"session/follow","payload":{"args":{"request":{
                    "address":address,"assistantStream":true,"maxMessages":limit,
                    "turnWindow":{"minMessages":minimum,"minTurns":turns}
                }}}}))?;
                continue;
            }
            let mut state = live.lock().unwrap();
            if frame.stream_id == host_id {
                // Every watch sees the same Host notifications. Refresh only for
                // descendants of this panel, not every session on the Host.
                if ready && v["event"] == "api-session/status" && v["args"][1] == false
                    && let Some(id) = v["args"][0].as_str()
                    && state.current().state.subagents.iter().any(|node| node.id == id)
                {
                    let id = id.to_owned();
                    let target = Arc::downgrade(live);
                    let events = events.clone();
                    let conn = conn.clone();
                    tokio::spawn(async move {
                        let request = json!({"request":{"sessionId":id}});
                        let Ok(Ok(projection)) = tokio::time::timeout(Duration::from_secs(10),
                            conn.rpc_call("session/projections", request)).await else { return; };
                        let Some(target) = target.upgrade() else { return; };
                        let state = target.lock().unwrap();
                        if state.children.settle(&id, &projection) {
                            let _ = events.send(ServerEvent::TranscriptUpdated { transcript: state.current().visible() });
                        }
                    });
                }
                if !state.host_event(sid, &client, &v)? {
                    continue;
                }
            } else if frame.stream_id == stats_id {
                let Some(seq) = v["seq"].as_u64().filter(|seq| *seq > stats_seq) else {
                    continue;
                };
                let Some(stats) = v["changes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|change| change["key"] == "sessionStats")
                    .and_then(|change| serde_json::from_value(change["val"].clone()).ok())
                else {
                    continue;
                };
                stats_seq = seq;
                if !ready {
                    pending_stats = Some(stats);
                    continue;
                }
                state.reducer.state.metrics.session_stats = Some(stats);
            } else if frame.stream_id == jobs_id {
                state.reducer.state.jobs=jobs(sid,&v);
                state.reducer.state.jobs_error=None;
            } else if frame.stream_id == stream_id {
                match v["type"].as_str() {
                    Some("snapshot") => {
                        if address["kind"] == "subagent" && (v["header"]["origin"] != "subagent"
                            || v["header"]["parentSession"] != address["parentSessionId"]
                            || v["header"]["id"] != sid)
                        {
                            bail!("subagent/unauthorized: snapshot does not match the requested child");
                        }
                        state.snapshot(&v)?;
                        let cut = v["projections"]["asOfSeq"]
                            .as_u64()
                            .unwrap_or(state.reducer.state.cursor);
                        if stats_seq > cut {
                            state.reducer.state.metrics.session_stats = pending_stats.take();
                        } else {
                            stats_seq = cut;
                            pending_stats = None;
                        }
                        if !ready {
                            loading.take();
                            if let Some(traffic) = &conn.gateway {
                                traffic.first_snapshot.send_replace(true);
                            }
                            tx.send(json!({"type":"open","streamId":jobs_id,"endpoint":"job/list","payload":{"args":{"request":{"sessionId":sid}}}}))?;
                        }
                        ready = true;
                    }
                    Some("event") if ready => {
                        let before = state.reducer.state.cursor;
                        state.durable(v["event"].clone())?;
                        if state.reducer.state.cursor > before {
                            logs.conversation(sid, &v["event"]);
                        }
                    }
                    Some("assistant-stream") if ready => state.stream(&v["frame"])?,
                    _ => continue,
                }
            } else {
                continue;
            }
            changed.send_replace(());
            if ready && events.receiver_count() > 0 {
                let _ = events.send(ServerEvent::TranscriptUpdated {
                    transcript: state.current().visible(),
                });
            }
        }
    }
    unreachable!("last snapshot attempt always returns a result")
}

impl Live {
    pub(super) fn queued_attachment(
        &self,
        item: &str,
        id: &str,
    ) -> Option<crate::types::AttachmentRef> {
        let row = self
            .inbox
            .slots
            .iter()
            .flatten()
            .find(|q| q.source_kind == "user" && q.inbox_id.as_deref() == Some(item))?;
        row.attachments
            .iter()
            .filter_map(crate::transcript::user_attachment)
            .find(|file| !file.id.is_empty() && file.id == id)
    }

    pub fn current(&self) -> TranscriptReducer {
        let mut r = self.reducer.clone();
        r.state.queue = self.inbox.placed();
        self.children.project(&mut r.state);
        r
    }

    pub(super) fn snapshot(&mut self, v: &Value) -> Result<()> {
        let records = v["records"]
            .as_array()
            .ok_or_else(|| anyhow!("session/follow missing snapshot records"))?;
        let mut records: Vec<_> = records.iter().filter_map(|r| r.get("event")).collect();
        records.sort_by_key(|event| event["seq"].as_u64());
        for &event in &records {
            self.apply_event(event.clone(), true)?;
            if v["header"]["origin"] == "side" && event["type"] == "session/end-seed"
                && event["data"]["inherited"] == true
            {
                self.reducer.hidden_rows = self.reducer.state.items.len();
            }
        }
        let values = &v["projections"]["values"];
        self.reducer.apply_context_projection(values);
        super::control::apply_snapshot(&mut self.reducer.state, v);
        let state = &mut self.reducer.state;
        state.cursor = v["cursor"].as_u64().unwrap_or(state.cursor);
        if let Some(cwd) = v["header"]["cwd"].as_str() {
            state.cwd = Some(cwd.to_owned());
        }
        let models = &values["modelSelection"];
        let selection = if models["next"].is_object() { &models["next"] } else { &models["lastUsed"] };
        if let Some(model) = selection["model"].as_str() {
            state.model = model.into();
            state.effort = selection["reasoningEffort"].as_str().unwrap_or_default().into();
        }
        self.inbox.snapshot(&values["inbox"], &records, state.cursor)?;
        if let Some(title) = values["title"].as_str() {
            state.title = title.into();
        }
        if let Some(preset) = values["agentPreset"].as_str() {
            state.preset = preset.into();
        }
        if let Some(permission) = values["permissions"]["currentValue"].as_str() {
            state.permission = permission.into();
        }
        self.revision = v["assistantStream"]["revision"].as_u64();
        if let Some(stream) = v["assistantStream"]["activeAttempt"]["stream"].as_array() {
            self.reducer.apply_stream_frame(&json!({"type":"start"}));
            for record in stream {
                let kind = match record["type"].as_str() {
                    Some("chunk") => {
                        self.reducer.apply_stream_frame(record);
                        continue;
                    }
                    Some("text-chunks") => "text-delta",
                    Some("reasoning-chunks") => "reasoning-delta",
                    _ => continue,
                };
                if let Some(texts) = record["texts"].as_array() {
                    let text = texts.iter().filter_map(Value::as_str).collect::<String>();
                    self.reducer.apply_stream_frame(
                        &json!({"type":"chunk","chunk":{"type":kind,"index":record["index"],"text":text}}),
                    );
                }
            }
        }
        self.children.snapshot(&self.reducer.state.session_id, &v["projections"]);
        self.ready = true;
        Ok(())
    }

    fn stream(&mut self, frame: &Value) -> Result<()> {
        if let Some(rev) = frame["revision"].as_u64() {
            if self.revision.is_some_and(|old| rev != old + 1) {
                bail!("session/follow stream revision gap");
            }
            self.revision = Some(rev);
        }
        // The durable assistant/message commits the live item; an early end must not duplicate it.
        if frame["type"] != "end" || frame["outcome"]["kind"] != "committed" {
            self.reducer.apply_stream_frame(frame);
        }
        Ok(())
    }

    pub(super) fn durable(&mut self, event: Value) -> Result<()> {
        self.apply_event(event, false)
    }

    fn apply_event(&mut self, mut event: Value, snapshot: bool) -> Result<()> {
        let kind = require_str(&event, "type")?;
        let seq = event["seq"].as_u64().ok_or_else(|| anyhow!("durable event missing seq"))?;
        let cursor = self.reducer.state.cursor;
        if cursor > 0 && seq <= cursor {
            return Ok(());
        }
        if cursor > 0 && seq > cursor + 1 {
            if !snapshot {
                bail!("durable event sequence gap: expected {}, got {seq}", cursor + 1);
            }
            // A bounded replacement snapshot need not cover the whole gap.
            self.reducer.state.cursor = seq - 1;
        }
        let data = &mut event["data"];
        match kind.as_str() {
            "subagent/catalog" => self.children.catalog_event(&self.reducer.state.session_id, seq, data),
            "agent/inbox/spliced" if !snapshot => self.inbox.splice(seq, data)?,
            "user/message" => {
                if let Some(id) = human_prompt(data).and_then(|m| m["source"]["rpcId"].as_str()) {
                    self.inbox.echoed.insert(id.to_owned());
                    self.inbox.forget(id);
                }
            }
            "turn/start" => self.reducer.state.turn_error = None,
            "step/start" if snapshot => self.reducer.state.running = true,
            "turn/end" => {
                self.last_end = Some(seq);
                if !snapshot {
                    self.inbox.settle(seq, &data["reason"]);
                }
                if data["reason"]["kind"] == "error" {
                    let error = &data["reason"]["error"];
                    self.reducer.state.turn_error = Some(format!(
                        "{}: {}",
                        error["code"].as_str().unwrap_or("DSH"),
                        error["message"].as_str().unwrap_or("Turn failed")
                    ));
                }
            }
            "model/selection" if data["reasoningEffort"].is_string() => {
                data["effort"] = data["reasoningEffort"].clone();
            }
            _ => {}
        }
        self.reducer.apply_durable_event(&event)?;
        super::control::apply_event(&mut self.reducer.state, &event);
        if !snapshot {
            self.inbox.cursor = seq;
        }
        Ok(())
    }

    fn host_event(&mut self, sid: &str, client: &str, v: &Value) -> Result<bool> {
        if super::control::host_event(&mut self.reducer.state, v) { return Ok(true); }
        let child_changed = self.children.host_event(v);
        if child_changed && !(v["event"] == "api-session/status" && v["args"][0] == sid) {
            return Ok(true);
        }
        match v["type"].as_str() {
            Some("cancel") => {
                let id = require_str(v, "eventId")?;
                self.reducer.resolve_approval(&id);
                self.reducer.resolve_question(&id);
            }
            Some("emit") if v["event"] == "api-session/error" && v["args"][0] == sid => {
                self.reducer.state.turn_error = v["args"][1].as_str().map(str::to_owned);
            }
            Some("emit") if v["event"] == "api-session/status" && v["args"][0] == sid => {
                self.reducer.state.running = v["args"][1] == true;
            }
            Some("waterfall") if v["agentId"] == sid => {
                let event_id = require_str(v, "eventId")?;
                let request = &v["request"];
                match v["event"].as_str() {
                    Some("approval/request") => self.reducer.push_approval(ApprovalRequest {
                        event_id,
                        session_id: sid.into(),
                        client_id: client.into(),
                        tool_name: request["toolName"].as_str().unwrap_or("tool").into(),
                        call_id: request["callId"].as_str().map(str::to_owned),
                        reason: request["displayReason"]["en"]
                            .as_str()
                            .or_else(|| request["reason"].as_str())
                            .unwrap_or_default()
                            .into(),
                        diff_preview: vec![],
                        created_at: now_ms(),
                    }),
                    Some("user-questions/request") => {
                        let first = &request["questions"][0];
                        let intent = if request["purpose"] == "schedule-authorization" {
                            "schedule-authorization"
                        } else {
                            first["intent"]["kind"].as_str().unwrap_or_default()
                        };
                        self.reducer.push_question(UserQuestionRequest {
                            event_id,
                            session_id: sid.into(),
                            client_id: client.into(),
                            intent: intent.to_owned(),
                            plan_markdown: first["detail"]
                                .as_str()
                                .filter(|_| intent == "plan-review")
                                .map(str::to_owned),
                            questions: serde_json::from_value(request["questions"].clone())?,
                            created_at: now_ms(),
                        })
                    }
                    _ => return Ok(false),
                }
            }
            _ => return Ok(false),
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn job_list_omits_attached_processes_and_retains_commands() {
        let rows = jobs(
            "s",
            &json!({"jobs":[
                {"id":"foreground","attached":true},
                {"id":"background","description":"Build","label":"bun run build"}
            ]}),
        );
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].description.as_deref(), Some("Build"));
        assert_eq!(rows[0].command, "bun run build");
    }

    #[test]
    fn silent_ack_is_reconciled_once_and_never_replayed() {
        let mut inbox = Inbox::default();
        let pending = QueuedMessage {
            request_id: "receipt".into(),
            created_at: 1,
            ..Default::default()
        };
        assert!(inbox.begin(pending).unwrap());
        assert!(!inbox.missing_echo(30_001));
        inbox.finish("receipt", Ok(Value::Null)).unwrap();
        assert!(!inbox.missing_echo(30_000));
        assert!(inbox.missing_echo(30_001));
        assert!(
            inbox
                .begin(QueuedMessage {
                    request_id: "newer".into(),
                    created_at: now_ms(),
                    ..Default::default()
                })
                .unwrap()
        );
        inbox.finish("newer", Ok(Value::Null)).unwrap();
        inbox.snapshot(&Value::Null, &[], 2).unwrap();
        assert!(inbox.placed()[0].failed);
        assert!(!inbox.placed()[1].failed);
        assert!(!inbox.missing_echo(60_001));
    }

    #[test]
    fn reconnect_restores_reasoning_and_settles_in_place() {
        let mut live = Live {
            reducer: TranscriptReducer::new("sample"), children: Default::default(),
            feedback_loaded: Default::default(), ready: false, failure: None, failure_reported: false,
            changes: watch::channel(()).1, last_end: None, inbox: Default::default(), revision: None,
        };
        live.snapshot(&json!({"cursor":2,"records":[
            {"event":{"seq":1,"type":"assistant/message","data":{"message":{"content":[{"type":"text","text":"first"}]},
                "stream":[{"type":"chunk","chunk":{"type":"block-end","index":0,"block":{"type":"reasoning","text":"history"}}}]}}},
            {"event":{"seq":2,"type":"turn/start","data":{"turn":2}}}
        ],"assistantStream":{"revision":7,"activeAttempt":{"stream":[
            {"type":"reasoning-chunks","index":2,"texts":["部分","内容"]},
            {"type":"reasoning-chunks","index":3,"texts":[" next"]}
        ]}}})).unwrap();
        assert_eq!(live.current().visible().items[0].reasoning.as_deref(), Some("history"));
        assert_eq!(live.current().visible().items[1].reasoning.as_deref(), Some("部分内容 next"));
        for frame in [
            json!({"type":"chunk","revision":8,"chunk":{"type":"block-end","index":2,"block":{"type":"reasoning","text":"修订"}}}),
            json!({"type":"chunk","revision":9,"chunk":{"type":"reasoning-delta","index":3,"text":"!"}}),
            json!({"type":"chunk","revision":10,"chunk":{"type":"block-end","index":4,"block":{"type":"reasoning","text":" final"}}}),
            json!({"type":"end","revision":11,"outcome":{"kind":"committed","eventType":"assistant/message","seq":3}}),
        ] { live.stream(&frame).unwrap(); }
        assert_eq!(live.current().visible().items[1].reasoning.as_deref(), Some("修订 next! final"));
        live.durable(json!({"seq":3,"type":"assistant/message","data":{"message":{"content":[
            {"type":"reasoning","text":"confirmed"},{"type":"text","text":"answer"}]}}})).unwrap();
        let rows = live.current().visible().items;
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[1].reasoning.as_deref(), Some("confirmed"));
        assert_eq!(rows[1].text, "answer");
        assert!(!rows[1].streaming);
    }
}

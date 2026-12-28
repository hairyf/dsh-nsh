use crate::types::{
    ApprovalRequest, ArtifactItem, AttachmentRef, ContextBreakdown, DiffFileView, DiffLine, MessageRole,
    SessionMetrics, TimelineTask, TodoItem, ToolCallView, TrajectoryHotspot, TrajectoryStep,
    TranscriptItem, TranscriptState, TurnTrace, UserQuestionRequest, now_ms,
};
use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::collections::BTreeMap;

mod rewind;

#[derive(Debug, Clone)]
pub struct TranscriptReducer {
    pub state: TranscriptState,
    pub(crate) hidden_rows: usize,
    live_item_index: Option<usize>,
    live_reasoning: ReasoningBlocks,
    last_event_ms: u64,
    attempt_first: BTreeMap<u64, u64>,
    declarations: BTreeMap<u32, Vec<ArtifactItem>>,
    prompt_boundary: Option<u64>,
    reply_candidate: Option<u64>,
    previous_seq: Option<u64>,
    live_start_ms: Option<u64>,
}

impl TranscriptReducer {
    pub fn new(session_id: impl Into<String>) -> Self {
        let sid = session_id.into();
        let state = TranscriptState {
            session_id: sid,
            backend: "dsh".to_owned(),
            permission: "workspace-write".to_owned(),
            preset: "standard".to_owned(),
            ..TranscriptState::default()
        };
        Self {
            state,
            hidden_rows: 0,
            live_item_index: None,
            live_reasoning: ReasoningBlocks::default(),
            last_event_ms: 0,
            attempt_first: BTreeMap::new(),
            declarations: BTreeMap::new(),
            prompt_boundary: None,
            reply_candidate: None,
            previous_seq: None,
            live_start_ms: None,
        }
    }

    pub fn apply_snapshot(&mut self, snapshot: &Value) -> Result<()> {
        let cursor = snapshot
            .get("cursor")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        self.state.items.clear();
        self.state.turns.clear();
        self.state.metrics = SessionMetrics::default();
        self.state.context = ContextBreakdown::default();
        self.state.running = false;
        self.live_start_ms = None;
        self.attempt_first.clear();
        self.state.trajectory.steps.clear();
        self.state.trajectory.hotspots.clear();
        self.state.changes.clear();
        self.state.artifacts.clear();
        self.declarations.clear();
        self.prompt_boundary = None;
        self.reply_candidate = None;
        self.previous_seq = None;
        self.live_item_index = None;
        self.live_reasoning.0.clear();
        self.state.cursor = 0;

        if let Some(header) = snapshot.get("header") {
            if let Some(cwd) = header.get("cwd").and_then(Value::as_str) {
                self.state.cwd = Some(cwd.to_owned());
            }
            if let Some(preset) = header.get("agentPreset").and_then(Value::as_str) {
                self.state.preset = preset.to_owned();
            }
        }

        if let Some(records) = snapshot.get("records").and_then(Value::as_array) {
            for ev in records {
                self.apply_durable_event(ev)?;
            }
        }
        if cursor > self.state.cursor {
            self.state.cursor = cursor;
        }
        self.apply_context_projection(&snapshot["projections"]["values"]);
        self.recompute_analytics();
        Ok(())
    }

    pub fn apply_durable_event(&mut self, event: &Value) -> Result<()> {
        let Some(kind) = event.get("type").and_then(Value::as_str) else {
            bail!("malformed durable event missing type");
        };
        let Some(seq) = event.get("seq").and_then(Value::as_u64) else {
            bail!("malformed durable event missing seq");
        };

        if seq <= self.state.cursor && self.state.cursor > 0 {
            return Ok(());
        }
        if self.state.cursor > 0 && seq > self.state.cursor + 1 {
            bail!(
                "durable event sequence gap: expected {}, got {}",
                self.state.cursor + 1,
                seq
            );
        }

        let ts = event["time"].as_u64().unwrap_or_default();
        let data = event.get("data").unwrap_or(&Value::Null);
        let step = data["step"].as_u64().unwrap_or_default();
        let turn = data["turn"].as_u64().and_then(|n| u32::try_from(n).ok());
        // A truncated snapshot cannot prove the edit point across a missing event.
        if self.previous_seq.and_then(|last| last.checked_add(1)) != Some(seq) {
            self.prompt_boundary = None;
            self.reply_candidate = None;
        }
        self.previous_seq = Some(seq);
        if matches!(kind, "tool/call" | "tool/result" | "llm/retry" | "turn/start") {
            self.reply_candidate = None;
        }

        match kind {
            "turn/start" => {
                self.finish_turn(None, "interrupted", self.last_event_ms);
                self.finalize_live_item();
                self.attempt_first.clear();
                self.state.running = true;
                self.state.metrics.turn_count += 1;
                self.state.turns.push(TurnTrace {
                    turn: turn.unwrap_or(self.state.metrics.turn_count), start_seq: seq, start: ts,
                    end_seq: None, end_reason: None, duration_ms: None,
                });
                self.state.working_activity.clear();
                self.live_start_ms = Some(ts);
            }
            "step/start" => self.live_start_ms = Some(ts),
            "request/context" => {
                if let Some(max) = data["contextWindow"].as_u64() {
                    self.state.context.max_tokens = max;
                }
            }
            "assistant/attempt" => {
                if let Some(first) = first_token(&data["stream"]) {
                    self.attempt_first.entry(step).and_modify(|t| *t = (*t).min(first)).or_insert(first);
                }
                // A failed attempt is not the next reply. In particular, do not
                // carry its provisional text or token count across a retry.
                self.discard_live_attempt();
            }
            "turn/end" => {
                if let Some(reply) = self.reply_candidate.take()
                    && data["reason"]["kind"] != "error"
                    && let Some(row) = self.state.items.iter_mut().rev().find(|m| m.seq == reply) {
                    row.fork_at_seq = Some(seq);
                }
                self.finish_turn(Some(seq), data["reason"]["kind"].as_str().unwrap_or("unknown"), ts);
                self.publish_declarations();
                self.live_start_ms = None;
                self.state.running = false;
                self.state.working_activity.clear();
                self.finalize_live_item();
            }
            "session/title" => {
                if let Some(t) = data.get("title").and_then(Value::as_str) {
                    self.state.title = t.to_owned();
                }
            }
            "model/selection" => {
                if let Some(m) = data.get("model").and_then(Value::as_str) {
                    self.state.model = m.to_owned();
                }
                if let Some(e) = data.get("effort").and_then(Value::as_str) {
                    self.state.effort = e.to_owned();
                }
            }
            "permission/preset" => {
                if let Some(p) = data.get("preset").and_then(Value::as_str) {
                    self.state.permission = p.to_owned();
                }
            }
            "plan/mode" => {
                if let Some(active) = data.get("active").and_then(Value::as_bool) {
                    self.state.plan_mode = active;
                }
            }
            "goal/change" => {
                self.state.goal.active = data.get("active").and_then(Value::as_bool).unwrap_or(true);
                self.state.goal.paused = data.get("paused").and_then(Value::as_bool).unwrap_or(false);
                if let Some(obj) = data.get("objective").and_then(Value::as_str) {
                    self.state.goal.objective = obj.to_owned();
                }
                if let Some(phase) = data.get("phase").and_then(Value::as_str) {
                    self.state.goal.phase = phase.to_owned();
                }
                self.state.goal.updated_at = ts;
            }
            "todo/write" => {
                if let Some(arr) = data.get("todos").and_then(Value::as_array) {
                    self.state.todos = arr
                        .iter()
                        .enumerate()
                        .map(|(idx, item)| TodoItem {
                            id: item
                                .get("id")
                                .and_then(Value::as_str)
                                .map(str::to_owned)
                                .unwrap_or_else(|| format!("todo-{}", idx + 1)),
                            title: item
                                .get("title")
                                .or_else(|| item.get("content"))
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_owned(),
                            status: item
                                .get("status")
                                .and_then(Value::as_str)
                                .unwrap_or("pending")
                                .to_owned(),
                        })
                        .collect();
                }
            }
            "plugin:timeline/update" | "plugin:timeline/tree" => {
                self.apply_timeline_data(data, ts);
            }
            "user/message" if rewind::apply_replacement(self, event) => {}
            // The Host also logs model-only context as user/message. Only the
            // source distinguishes human text from injected notes. Always
            // consume the sequence below, including for hidden messages.
            "user/message" if human_prompt(data).is_some() => {
                let data = human_prompt(data).unwrap();
                // A steer must follow, not be overtaken by, an earlier tool batch.
                if self.live_item_index.is_some_and(|i| !self.state.items[i].tools.is_empty()) {
                    self.finalize_live_item();
                }
                let text = extract_text_content(data);
                let attachments = user_attachments(data);
                self.state.items.push(TranscriptItem {
                    id: format!("msg-{seq}"),
                    feedback_message_id: None,
                    request_id: data["source"]["rpcId"].as_str().map(str::to_owned),
                    fork_at_seq: self.prompt_boundary,
                    interrupted: false,
                    is_final_answer: false,
                    seq,
                    turn: turn.unwrap_or_else(|| self.current_turn()),
                    role: MessageRole::User,
                    text,
                    reasoning: None,
                    reasoning_translated: None,
                    streaming: false,
                    tools: Vec::new(),
                    attachments,
                    dsh_ui_blocks: Vec::new(),
                    dsh_app_blocks: Vec::new(),
                    timestamp: ts,
                    model: None,
                    input_tokens: 0,
                    output_tokens: 0,
                    reasoning_tokens: None,
                    cache_read_tokens: 0,
                    duration_ms: 0,
                    feedback: None,
                    version_index: 1,
                    version_count: 1,
                });
            }
            "assistant/message" => {
                let message = &data["message"];
                let body = if message["content"].is_array() { message } else { data };
                // Match the Host's feedback projection. A replacement can carry
                // the same text as a reply without being a ratable append.
                let feedback_message_id = message["id"].as_str().filter(|id| {
                    !id.trim().is_empty() && event["surfaceOp"] == "append"
                        && message["role"] == "assistant"
                        && body["content"].as_array().is_some_and(|parts| !parts.is_empty())
                }).map(str::to_owned);
                let text = extract_text_content(body);
                self.reply_candidate = (!text.trim().is_empty()).then_some(seq);
                let (reasoning, reasoning_tokens) = settled_reasoning(data, body);
                let is_final_answer = final_answer(message, &body["content"]);
                let interrupted = data["interrupted"] == true;
                let model = message["source"]["model"].as_str().unwrap_or(&self.state.model).to_owned();
                let ordinal = turn.unwrap_or_else(|| self.current_turn());
                let (dsh_ui_blocks, dsh_app_blocks) = extract_rich_fences(&text);
                let (input_tok, output_tok, cache_tok) = token_usage(&data["usage"]);
                if data["usage"].is_object() {
                    self.state.context = ContextBreakdown { total_tokens: input_tok,
                        max_tokens: self.state.context.max_tokens, ..Default::default() };
                }
                let first = first_token(&data["stream"]).into_iter().chain(self.attempt_first.remove(&step)).min();
                if let Some(first) = first {
                    self.record_tps_sample(output_tok, ts.saturating_sub(first));
                }
                let duration_ms = self
                    .live_start_ms
                    .take()
                    .map(|s| ts.saturating_sub(s))
                    .unwrap_or(0);

                self.live_reasoning.0.clear();
                self.state.working_activity.clear();
                if let Some(idx) = self.live_item_index.take()
                    && let Some(item) = self.state.items.get_mut(idx)
                {
                    item.seq = seq;
                    item.feedback_message_id = feedback_message_id;
                    item.turn = ordinal;
                    item.model = Some(model.clone());
                    item.is_final_answer = is_final_answer;
                    item.interrupted = interrupted;
                    item.text = text;
                    if reasoning.is_some() {
                        item.reasoning = reasoning;
                    }
                    item.streaming = false;
                    item.dsh_ui_blocks = dsh_ui_blocks;
                    item.dsh_app_blocks = dsh_app_blocks;
                    item.input_tokens = input_tok;
                    item.output_tokens = output_tok;
                    item.reasoning_tokens = reasoning_tokens.or(item.reasoning_tokens);
                    item.cache_read_tokens = cache_tok;
                    item.duration_ms = duration_ms;
                    item.timestamp = ts;
                } else {
                    self.state.items.push(TranscriptItem {
                        id: format!("msg-{seq}"),
                        feedback_message_id,
                        request_id: None,
                        fork_at_seq: None,
                        is_final_answer,
                        interrupted,
                        seq,
                        turn: ordinal,
                        role: MessageRole::Assistant,
                        text,
                        reasoning,
                        reasoning_translated: None,
                        streaming: false,
                        tools: Vec::new(),
                        attachments: Vec::new(),
                        dsh_ui_blocks,
                        dsh_app_blocks,
                        timestamp: ts,
                        model: Some(model.clone()),
                        input_tokens: input_tok,
                        output_tokens: output_tok,
                        reasoning_tokens,
                        cache_read_tokens: cache_tok,
                        duration_ms,
                        feedback: None,
                        version_index: 1,
                        version_count: 1,
                    });
                }

                self.state.trajectory.steps.push(TrajectoryStep {
                    id: format!("step-{seq}"),
                    turn: ordinal,
                    kind: "assistant".to_owned(),
                    label: model,
                    tool: None,
                    status: if interrupted { "interrupted" } else { "done" }.into(),
                    duration_ms,
                    tokens: input_tok + output_tok,
                    error: None,
                    started_at: ts.saturating_sub(duration_ms),
                });
            }
            "tool/call" => {
                let call_id = data
                    .get("callId")
                    .or_else(|| data.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("call")
                    .to_owned();
                let name = data
                    .get("name")
                    .or_else(|| data.get("toolName"))
                    .and_then(Value::as_str)
                    .unwrap_or("tool")
                    .to_owned();
                let parsed = data["arguments"].as_str().map(|raw| serde_json::from_str(raw)
                    .unwrap_or_else(|_| Value::String(raw.to_owned())));
                let args = parsed.as_ref().or_else(|| data.get("args")).or_else(|| data.get("input")).unwrap_or(&Value::Null);
                let mut tool_view = build_tool_call_view(&call_id, &name, args);
                tool_view.call_seq = Some(seq);
                self.state.working_activity = format!("Running {name}");

                if !tool_view.diff.is_empty() {
                    for df in &tool_view.diff {
                        self.upsert_change(df.clone());
                    }
                }

                let idx = self.ensure_active_assistant_item(seq, ts);
                if let Some(ordinal) = turn { self.state.items[idx].turn = ordinal; }
                self.state.items[idx].tools.push(tool_view);
                self.state.trajectory.steps.push(TrajectoryStep {
                    id: format!("tool-{seq}-{call_id}"),
                    turn: turn.unwrap_or_else(|| self.current_turn()),
                    kind: "tool".to_owned(),
                    label: name.clone(),
                    tool: Some(name),
                    status: "running".to_owned(),
                    duration_ms: 0,
                    tokens: 0,
                    error: None,
                    started_at: ts,
                });
            }
            "tool/result" => {
                // dsh-adapter/compat/messages.ts: older logs wrapped the payload
                // in a tool-result block. Replays and follow must agree on it.
                let message = data.get("message").filter(|v| v.is_object()).unwrap_or(data);
                let block = &message["content"][0];
                let payload = if block["type"] == "tool-result" { block } else { message };
                let call_id = payload["toolCallId"].as_str().or_else(|| message["toolCallId"].as_str())
                    .or_else(|| message["source"]["callId"].as_str())
                    .or_else(|| data["callId"].as_str()).or_else(|| data["id"].as_str()).unwrap_or("call");
                let is_err = payload["isError"] == true || data["ok"] == false || data["error"].is_object();
                let mut output = format_tool_output(payload);
                if output.is_empty() && is_err {
                    output = data["error"]["reason"].as_str().or_else(|| data["error"]["message"].as_str())
                        .unwrap_or_default().to_owned();
                }
                let source = match event["sourceEventSeqs"].as_array().map(Vec::as_slice) {
                    Some([value]) => value.as_u64(),
                    _ => None,
                };
                let mut matched = None;

                for item in self.state.items.iter_mut().rev() {
                    if let Some(tool) = item.tools.iter_mut().rev().find(|t| t.call_id == call_id && (source.is_none() || t.call_seq == source)) {
                        matched = tool.call_seq;
                        tool.result_seq = Some(seq);
                        tool.failure_code = data["error"]["code"].as_str().map(str::to_owned);
                        tool.failure_name = data["error"]["name"].as_str().map(str::to_owned);
                        tool.failure_reason = data["error"]["reason"].as_str().map(str::to_owned);
                        tool.result_meta = data["meta"].clone();
                        tool.status = if is_err { "error" } else { "done" }.to_owned();
                        tool.output_preview = output.clone();
                        break;
                    }
                }

                if let Some(step) = self
                    .state
                    .trajectory
                    .steps
                    .iter_mut()
                    .rev()
                    .find(|s| matched.is_some_and(|seq| s.id == format!("tool-{seq}-{call_id}")))
                {
                    step.status = if is_err { "error" } else { "done" }.to_owned();
                    step.duration_ms = ts.saturating_sub(step.started_at);
                    if let Some(tool) = self.state.items.iter_mut().rev().flat_map(|m| &mut m.tools).find(|t| t.call_seq == matched) {
                        tool.duration_ms = Some(step.duration_ms);
                    }
                    if is_err {
                        step.error = Some(output);
                    }
                }
            }
            "deliverables/presented" => {
                if let Some(turn) = turn.filter(|t| *t > 0)
                    && data["callId"].as_str().is_some_and(|s| !s.is_empty())
                    && let Some(files) = data["files"].as_array() {
                    let declared = self.declarations.entry(turn).or_default();
                    for (index, f) in files.iter().enumerate() {
                        let path = f.get("path").and_then(Value::as_str).unwrap_or("").to_owned();
                        if path.trim().is_empty() || !(f["description"].is_null() || f["description"].is_string()) {
                            continue;
                        }
                        let name = std::path::Path::new(&path)
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or(&path)
                            .to_owned();
                        let file = ArtifactItem {
                            id: format!("art-{seq}-{index}"),
                            end_seq: None,
                            description: f["description"].as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned),
                            path,
                            name,
                            kind: f
                                .get("kind")
                                .and_then(Value::as_str)
                                .unwrap_or("file")
                                .to_owned(),
                            size_bytes: f.get("size").and_then(Value::as_u64).unwrap_or(0),
                            updated_at: ts,
                        };
                        if let Some(old) = declared.iter_mut().find(|old| old.path == file.path) {
                            *old = file;
                        } else {
                            declared.push(file);
                        }
                    }
                    self.publish_declarations();
                }
            }
            _ => {}
        }

        self.state.cursor = seq;
        if !matches!(kind, "agent/inbox/spliced" | "turn/start" | "step/start" | "system/message") {
            self.prompt_boundary = Some(seq);
        }
        self.last_event_ms = ts;
        self.recompute_analytics();
        Ok(())
    }

    pub fn apply_stream_frame(&mut self, frame: &Value) {
        let now = now_ms();
        let kind = frame.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "start" => {
                self.state.running = true;
                self.ensure_active_assistant_item(self.state.cursor + 1, now);
            }
            "chunk" => {
                let chunk = frame.get("chunk").unwrap_or(&Value::Null);
                let ctype = chunk.get("type").and_then(Value::as_str).unwrap_or("");
                let idx = self.ensure_active_assistant_item(self.state.cursor + 1, now);
                match ctype {
                    "text-delta" => {
                        if let Some(delta) = chunk.get("text").or_else(|| chunk.get("delta")).and_then(Value::as_str) {
                            self.state.items[idx].text.push_str(delta);
                            self.state.items[idx].streaming = true;
                        }
                    }
                    "reasoning-delta" | "block-end" if reasoning_part(chunk).is_some() => {
                        let item = &mut self.state.items[idx];
                        let buf = item.reasoning.get_or_insert_with(String::new);
                        self.live_reasoning.chunk(buf, chunk);
                        item.streaming = true;
                        if buf.trim().is_empty() { self.state.working_activity.clear(); }
                        else { self.state.working_activity = "Reasoning".to_owned(); }
                    }
                    "usage" => {
                        let usage = chunk.get("usage").unwrap_or(chunk);
                        let (input, output, cache) = token_usage(usage);
                        let item = &mut self.state.items[idx];
                        item.input_tokens = input;
                        item.output_tokens = output;
                        item.reasoning_tokens = usage["reasoningTokens"].as_u64().or(item.reasoning_tokens);
                        item.cache_read_tokens = cache;
                    }
                    _ => {}
                }
            }
            "end" if frame["outcome"]["kind"] == "abandoned" => self.discard_live_attempt(),
            "end" => {
                self.finalize_live_item();
            }
            _ => {}
        }
        self.recompute_analytics();
    }

    pub fn push_approval(&mut self, req: ApprovalRequest) {
        self.state.approvals.retain(|a| a.event_id != req.event_id);
        self.state.approvals.push(req);
    }

    pub fn resolve_approval(&mut self, event_id: &str) {
        self.state.approvals.retain(|a| a.event_id != event_id);
    }

    pub fn push_question(&mut self, req: UserQuestionRequest) {
        self.state.questions.retain(|q| q.event_id != req.event_id);
        self.state.questions.push(req);
    }

    pub fn resolve_question(&mut self, event_id: &str) {
        self.state.questions.retain(|q| q.event_id != event_id);
    }

    pub fn export_markdown(&self) -> String {
        let mut out = String::new();
        let title = if self.state.title.is_empty() {
            &self.state.session_id
        } else {
            &self.state.title
        };
        out.push_str(&format!("# {title}\n\n"));
        out.push_str(&format!(
            "- Session: `{}`\n- Backend: `{}`\n- Model: `{}` ({})\n\n---\n\n",
            self.state.session_id, self.state.backend, self.state.model, self.state.effort
        ));
        for item in &self.state.items {
            let heading = match item.role {
                MessageRole::User => "## User",
                MessageRole::Assistant => "## Assistant",
                MessageRole::System => "## System",
                MessageRole::Developer => "## Developer",
                MessageRole::Tool => "## Tool",
            };
            out.push_str(heading);
            out.push_str("\n\n");
            if let Some(reason) = &item.reasoning
                && !reason.is_empty()
            {
                out.push_str("<details><summary>Reasoning</summary>\n\n");
                out.push_str(reason);
                out.push_str("\n\n</details>\n\n");
            }
            if !item.text.is_empty() {
                out.push_str(&item.text);
                out.push_str("\n\n");
            }
            for tool in &item.tools {
                out.push_str(&format!(
                    "> **{}** (`{}`): {}\n\n",
                    tool.name, tool.status, tool.summary
                ));
            }
        }
        out
    }

    pub fn nth_latest_assistant_reply(&self, n: usize) -> Option<&str> {
        let target = n.max(1);
        self.state
            .items
            .iter()
            .rev()
            .filter(|i| i.role == MessageRole::Assistant && !i.text.trim().is_empty())
            .nth(target - 1)
            .map(|i| i.text.as_str())
    }

    pub fn build_recap(&self) -> Value {
        let user_msgs: Vec<&str> = self
            .state
            .items
            .iter()
            .filter(|i| i.role == MessageRole::User)
            .map(|i| i.text.as_str())
            .collect();
        let last_assistant = self.nth_latest_assistant_reply(1).unwrap_or("");
        let suggested_title = user_msgs
            .first()
            .map(|s| {
                let first_line = s.lines().next().unwrap_or("").trim();
                first_line.chars().take(48).collect::<String>()
            })
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("Session {}", &self.state.session_id));

        let summary = format!(
            "{} turns, {} tool calls, {} changed files. Latest: {}",
            self.state.metrics.turn_count,
            self.state.items.iter().map(|i| i.tools.len()).sum::<usize>(),
            self.state.changes.len(),
            last_assistant.chars().take(160).collect::<String>()
        );
        json!({
            "summary": summary,
            "suggestedTitle": suggested_title
        })
    }

    // A paged snapshot can begin many turns into a conversation. The number
    // of loaded starts is not the host's turn ordinal.
    fn current_turn(&self) -> u32 {
        self.state.turns.last().map(|t| t.turn).unwrap_or(self.state.metrics.turn_count.max(1))
    }

    fn ensure_active_assistant_item(&mut self, seq: u64, ts: u64) -> usize {
        if let Some(idx) = self.live_item_index
            && idx < self.state.items.len()
        {
            return idx;
        }
        self.state.items.push(TranscriptItem {
            id: format!("live-{seq}"),
            feedback_message_id: None,
            request_id: None,
            fork_at_seq: None,
            is_final_answer: false,
            interrupted: false,
            seq,
            turn: self.current_turn(),
            role: MessageRole::Assistant,
            text: String::new(),
            reasoning: None,
            reasoning_translated: None,
            streaming: true,
            tools: Vec::new(),
            attachments: Vec::new(),
            dsh_ui_blocks: Vec::new(),
            dsh_app_blocks: Vec::new(),
            timestamp: ts,
            model: Some(self.state.model.clone()),
            input_tokens: 0,
            output_tokens: 0,
            reasoning_tokens: None,
            cache_read_tokens: 0,
            duration_ms: 0,
            feedback: None,
            version_index: 1,
            version_count: 1,
        });
        let idx = self.state.items.len() - 1;
        self.live_item_index = Some(idx);
        idx
    }

    fn discard_live_attempt(&mut self) {
        // The live item can also own a preceding durable batch of tools.
        self.live_reasoning.0.clear();
        self.state.working_activity.clear();
        if let Some(idx) = self.live_item_index
            && let Some(item) = self.state.items.get_mut(idx)
        {
            item.text.clear();
            item.reasoning = None;
            item.reasoning_tokens = None;
            item.input_tokens = 0;
            item.output_tokens = 0;
            item.cache_read_tokens = 0;
        }
    }

    fn finalize_live_item(&mut self) {
        self.live_reasoning.0.clear();
        if let Some(idx) = self.live_item_index.take()
            && let Some(item) = self.state.items.get_mut(idx)
        {
            item.streaming = false;
            let (ui, app) = extract_rich_fences(&item.text);
            item.dsh_ui_blocks = ui;
            item.dsh_app_blocks = app;
        }
    }

    fn publish_declarations(&mut self) {
        if self.declarations.is_empty() { return; }
        self.state.artifacts.clear();
        for trace in &self.state.turns {
            let Some(end_seq) = trace.end_seq else { continue };
            if let Some(files) = self.declarations.get(&trace.turn) {
                self.state.artifacts.extend(files.iter().cloned().map(|mut file| {
                    file.end_seq = Some(end_seq);
                    file
                }));
            }
        }
    }

    fn finish_turn(&mut self, end_seq: Option<u64>, reason: &str, end: u64) {
        if let Some(trace) = self.state.turns.last_mut().filter(|trace| trace.end_reason.is_none()) {
            trace.end_seq = end_seq;
            trace.end_reason = Some(reason.to_owned());
            trace.duration_ms = end.checked_sub(trace.start);
        }
    }

    pub(crate) fn apply_context_projection(&mut self, values: &Value) {
        let pressure = &values["contextPressure"];
        let ctx = &mut self.state.context;
        if let Some(used) = pressure["projectedTokens"].as_u64().or_else(|| pressure["pressureTokens"].as_u64()) {
            ctx.total_tokens = used;
        }
        if let Some(max) = pressure["contextWindow"].as_u64() { ctx.max_tokens = max; }
        let breakdown = &values["contextBreakdown"];
        ctx.system_tokens = breakdown["systemTokens"].as_u64().unwrap_or_default();
        ctx.tool_tokens = breakdown["toolsTokens"].as_u64().unwrap_or_default();
        ctx.prompt_tokens = breakdown["messageTokens"].as_u64().unwrap_or_default();
        ctx.percent = percentage(ctx.total_tokens, ctx.max_tokens);
    }

    fn record_tps_sample(&mut self, output: u64, decoding_ms: u64) {
        if output > 0 && decoding_ms >= 200 {
            let tps = (output as f64) * 1000.0 / decoding_ms as f64;
            self.state.metrics.tps_current = tps;
            self.state.metrics.tps_samples.push(tps);
            if self.state.metrics.tps_samples.len() > 12 {
                self.state.metrics.tps_samples.remove(0);
            }
            let sum: f64 = self.state.metrics.tps_samples.iter().sum();
            self.state.metrics.tps_avg = sum / (self.state.metrics.tps_samples.len() as f64);
            let mut sorted = self.state.metrics.tps_samples.clone();
            sorted.sort_by(|a, b| a.total_cmp(b));
            let p95_idx = ((sorted.len() as f64) * 0.95).floor() as usize;
            self.state.metrics.tps_p95 = sorted[p95_idx.min(sorted.len() - 1)];
        }
    }

    fn apply_timeline_data(&mut self, data: &Value, ts: u64) {
        if let Some(title) = data.get("title").and_then(Value::as_str) {
            self.state.timeline.plan_title = title.to_owned();
        }
        if let Some(id) = data.get("treeId").and_then(Value::as_str) {
            self.state.timeline.active_plan_id = Some(id.to_owned());
        }
        if let Some(paused) = data.get("paused").and_then(Value::as_bool) {
            self.state.timeline.paused = paused;
        }
        if let Some(tasks) = data.get("tasks").and_then(Value::as_array) {
            self.state.timeline.tasks = tasks
                .iter()
                .enumerate()
                .map(|(i, t)| TimelineTask {
                    id: t
                        .get("id")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                        .unwrap_or_else(|| format!("task-{}", i + 1)),
                    title: t.get("title").and_then(Value::as_str).unwrap_or("").to_owned(),
                    status: t
                        .get("status")
                        .and_then(Value::as_str)
                        .unwrap_or("pending")
                        .to_owned(),
                    priority: t.get("priority").and_then(Value::as_u64).filter(|n| *n <= 3).map(|n| n as u8),
                    note: t.get("note").and_then(Value::as_str).unwrap_or("").to_owned(),
                    parent_id: t.get("parentId").and_then(Value::as_str).map(str::to_owned),
                    updated_at: ts,
                })
                .collect();
            let total = self.state.timeline.tasks.len().max(1);
            let done = self
                .state
                .timeline
                .tasks
                .iter()
                .filter(|t| t.status == "done" || t.status == "completed")
                .count();
            self.state.timeline.progress_percent = ((done * 100) / total) as u8;
        }
    }

    fn upsert_change(&mut self, change: DiffFileView) {
        if let Some(existing) = self.state.changes.iter_mut().find(|c| c.path == change.path) {
            *existing = change;
        } else {
            self.state.changes.push(change);
        }
    }

    fn recompute_analytics(&mut self) {
        let ctx = &mut self.state.context;
        ctx.percent = percentage(ctx.total_tokens, ctx.max_tokens);
        let metrics = &mut self.state.metrics;
        metrics.input_tokens = 0;
        metrics.output_tokens = 0;
        metrics.cache_read_tokens = 0;
        metrics.request_cache_hit_rate = 0.0;
        for item in &self.state.items {
            metrics.input_tokens += item.input_tokens;
            metrics.output_tokens += item.output_tokens;
            metrics.cache_read_tokens += item.cache_read_tokens;
            if item.input_tokens > 0 {
                metrics.request_cache_hit_rate = percentage(item.cache_read_tokens, item.input_tokens);
            }
        }
        metrics.cache_hit_rate = percentage(metrics.cache_read_tokens, metrics.input_tokens);

        let mut map: BTreeMap<(String, String), TrajectoryHotspot> = BTreeMap::new();
        for step in &self.state.trajectory.steps {
            let key = step.tool.clone().unwrap_or_else(|| step.label.clone());
            let entry = map
                .entry((key.clone(), step.kind.clone()))
                .or_insert_with(|| TrajectoryHotspot {
                    key,
                    kind: step.kind.clone(),
                    count: 0,
                    total_ms: 0,
                    total_tokens: 0,
                    error_count: 0,
                });
            entry.count += 1;
            entry.total_ms += step.duration_ms;
            entry.total_tokens += step.tokens;
            if step.status == "error" {
                entry.error_count += 1;
            }
        }
        let mut hotspots: Vec<TrajectoryHotspot> = map.into_values().collect();
        hotspots.sort_by(|a, b| b.total_ms.cmp(&a.total_ms).then(b.count.cmp(&a.count)));
        self.state.trajectory.hotspots = hotspots;
    }
}

pub fn filter_trajectory_steps(steps: &[TrajectoryStep], query: &str) -> Vec<TrajectoryStep> {
    let tokens: Vec<&str> = query.split_whitespace().collect();
    if tokens.is_empty() {
        return steps.to_vec();
    }
    steps
        .iter()
        .filter(|s| {
            tokens.iter().all(|tok| {
                if let Some(val) = tok.strip_prefix("tool:") {
                    s.tool
                        .as_deref()
                        .map(|t| t.to_ascii_lowercase().contains(&val.to_ascii_lowercase()))
                        .unwrap_or(false)
                } else if let Some(val) = tok.strip_prefix("kind:") {
                    s.kind.eq_ignore_ascii_case(val)
                } else if let Some(val) = tok.strip_prefix("turn:") {
                    val.parse::<u32>().ok() == Some(s.turn)
                } else if *tok == "err:" || *tok == "err:true" {
                    s.status == "error" || s.error.is_some()
                } else if *tok == "run:" || *tok == "run:true" {
                    s.status == "running"
                } else if let Some(sec_str) = tok.strip_prefix('>').and_then(|v| v.strip_suffix('s'))
                {
                    sec_str
                        .parse::<u64>()
                        .map(|sec| s.duration_ms > sec * 1000)
                        .unwrap_or(true)
                } else if let Some(k_str) =
                    tok.strip_prefix("tok>").and_then(|v| v.strip_suffix('k'))
                {
                    k_str
                        .parse::<u64>()
                        .map(|k| s.tokens > k * 1000)
                        .unwrap_or(true)
                } else {
                    let needle = tok.to_ascii_lowercase();
                    s.label.to_ascii_lowercase().contains(&needle)
                        || s.tool
                            .as_deref()
                            .unwrap_or("")
                            .to_ascii_lowercase()
                            .contains(&needle)
                }
            })
        })
        .cloned()
        .collect()
}

fn percentage(part: u64, total: u64) -> f64 {
    if total == 0 { 0.0 } else { part as f64 * 100.0 / total as f64 }
}

fn token_usage(usage: &Value) -> (u64, u64, u64) {
    let cache = usage["cacheReadTokens"].as_u64().or_else(|| usage["prompt_cache_hit_tokens"].as_u64()).unwrap_or_default();
    // DSH excludes cache reads and writes from inputTokens. OpenAI prompt_tokens already includes them.
    let input = usage["prompt_tokens"].as_u64().unwrap_or_else(|| {
        usage["inputTokens"].as_u64().unwrap_or_default() + cache + usage["cacheWriteTokens"].as_u64().unwrap_or_default()
    });
    let output = usage["outputTokens"].as_u64().or_else(|| usage["completion_tokens"].as_u64()).unwrap_or_default();
    (input, output, cache)
}

fn first_token(stream: &Value) -> Option<u64> {
    stream.as_array()?.iter().filter_map(|r| match r["type"].as_str()? {
        "chunk" if matches!(r["chunk"]["type"].as_str()?, "text-delta" | "reasoning-delta" | "tool-call-delta") => r["time"].as_u64(),
        "text-chunks" | "reasoning-chunks" | "tool-call-chunks" => r["time0"].as_u64(),
        _ => None,
    }).min()
}

fn final_answer(message: &Value, content: &Value) -> bool {
    let source = &message["source"];
    let replay = &source["replayState"];
    if message["role"] != "assistant" || source["kind"] != "model"
        || replay["response"]["kind"] != "pi-ai" || replay["response"]["version"] != 2 {
        return false;
    }
    let (Some(parts), Some(blocks)) = (content.as_array(), replay["blocks"].as_array()) else { return false };
    parts.len() == blocks.len() && parts.iter().zip(blocks).any(|(part, block)| {
        if part["type"] != "text" || block["type"] != "text" || part["text"].as_str().is_none_or(|s| s.trim().is_empty()) {
            return false;
        }
        block["textSignature"].as_str().and_then(|s| serde_json::from_str::<Value>(s).ok()).is_some_and(|m| {
            m["v"] == 1 && m["phase"] == "final_answer" && m["id"].as_str().is_some_and(|s| !s.is_empty())
        })
    })
}

pub fn parse_unified_diff(raw: &str) -> Vec<DiffFileView> {
    let mut files: Vec<DiffFileView> = Vec::new();
    let mut current: Option<DiffFileView> = None;
    let mut old_ln = 0usize;
    let mut new_ln = 0usize;

    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix("*** Update File: ") {
            if let Some(f) = current.take() {
                files.push(f);
            }
            current = Some(DiffFileView {
                path: rest.trim().to_owned(),
                status: "modified".to_owned(),
                additions: 0,
                deletions: 0,
                lines: Vec::new(),
            });
            old_ln = 1;
            new_ln = 1;
            continue;
        }
        if let Some(rest) = line.strip_prefix("*** Add File: ") {
            if let Some(f) = current.take() {
                files.push(f);
            }
            current = Some(DiffFileView {
                path: rest.trim().to_owned(),
                status: "added".to_owned(),
                additions: 0,
                deletions: 0,
                lines: Vec::new(),
            });
            old_ln = 1;
            new_ln = 1;
            continue;
        }
        if let Some(rest) = line.strip_prefix("*** Delete File: ") {
            if let Some(f) = current.take() {
                files.push(f);
            }
            current = Some(DiffFileView {
                path: rest.trim().to_owned(),
                status: "deleted".to_owned(),
                additions: 0,
                deletions: 0,
                lines: Vec::new(),
            });
            old_ln = 1;
            new_ln = 1;
            continue;
        }
        if let Some(rest) = line.strip_prefix("+++ b/") {
            if let Some(f) = current.take() {
                files.push(f);
            }
            current = Some(DiffFileView {
                path: rest.trim().to_owned(),
                status: "modified".to_owned(),
                additions: 0,
                deletions: 0,
                lines: Vec::new(),
            });
            continue;
        }
        if line.starts_with("@@") {
            if let Some((o, n)) = parse_hunk_header(line) {
                old_ln = o;
                new_ln = n;
            }
            if let Some(f) = current.as_mut() {
                f.lines.push(DiffLine {
                    kind: "hunk".to_owned(),
                    old_line: None,
                    new_line: None,
                    text: line.to_owned(),
                });
            }
            continue;
        }
        if let Some(f) = current.as_mut() {
            if let Some(added) = line.strip_prefix('+') {
                f.additions += 1;
                f.lines.push(DiffLine {
                    kind: "add".to_owned(),
                    old_line: None,
                    new_line: Some(new_ln),
                    text: added.to_owned(),
                });
                new_ln += 1;
            } else if let Some(removed) = line.strip_prefix('-') {
                f.deletions += 1;
                f.lines.push(DiffLine {
                    kind: "del".to_owned(),
                    old_line: Some(old_ln),
                    new_line: None,
                    text: removed.to_owned(),
                });
                old_ln += 1;
            } else if !line.starts_with("***") && !line.starts_with("diff ") && !line.starts_with("--- ") {
                let text = line.strip_prefix(' ').unwrap_or(line);
                f.lines.push(DiffLine {
                    kind: "ctx".to_owned(),
                    old_line: Some(old_ln),
                    new_line: Some(new_ln),
                    text: text.to_owned(),
                });
                old_ln += 1;
                new_ln += 1;
            }
        }
    }
    if let Some(f) = current {
        files.push(f);
    }
    files
}

fn parse_hunk_header(line: &str) -> Option<(usize, usize)> {
    let parts: Vec<&str> = line.split_whitespace().collect();
    let old_part = parts.get(1)?.strip_prefix('-')?;
    let new_part = parts.get(2)?.strip_prefix('+')?;
    let old_start = old_part.split(',').next()?.parse().ok()?;
    let new_start = new_part.split(',').next()?.parse().ok()?;
    Some((old_start, new_start))
}

fn build_tool_call_view(call_id: &str, name: &str, args: &Value) -> ToolCallView {
    let mut diff = Vec::new();
    let mut card_kind = "generic".to_owned();
    let summary = match name {
        "apply_patch" => {
            card_kind = "patch".to_owned();
            if let Some(patch) = args.get("patch").or_else(|| args.get("input")).and_then(Value::as_str) {
                diff = parse_unified_diff(patch);
            }
            let files: Vec<&str> = diff.iter().map(|d| d.path.as_str()).collect();
            if files.is_empty() {
                "Apply patch".to_owned()
            } else {
                format!("Patch {}", files.join(", "))
            }
        }
        "bash" | "shell" | "run_command" => {
            card_kind = "command".to_owned();
            let cmd = args
                .get("command")
                .or_else(|| args.get("cmd"))
                .and_then(Value::as_str)
                .unwrap_or("");
            format!("$ {}", cmd.lines().next().unwrap_or(cmd))
        }
        "create_worktree" => {
            card_kind = "worktree".to_owned();
            let branch = args.get("branch").and_then(Value::as_str).unwrap_or("worktree");
            format!("Worktree({branch})")
        }
        "present" => {
            card_kind = "present".to_owned();
            let path = args.get("path").and_then(Value::as_str).unwrap_or("deliverable");
            format!("Present {path}")
        }
        "session_search" | "session_event_search" => {
            card_kind = "search".to_owned();
            let q = args.get("query").and_then(Value::as_str).unwrap_or("");
            format!("Search sessions: {q}")
        }
        "timeline_tasks" | "timeline_tree" => {
            card_kind = "timeline".to_owned();
            "Update task timeline".to_owned()
        }
        _ => {
            if let Some(path) = args.get("path").or_else(|| args.get("file_path")).and_then(Value::as_str) {
                format!("{name} {path}")
            } else if let Some(q) = args.get("query").and_then(Value::as_str) {
                format!("{name} \"{q}\"")
            } else {
                name.to_owned()
            }
        }
    };

    let args_preview = format_compact_args(args);
    ToolCallView {
        call_id: call_id.to_owned(),
        call_seq: None,
        result_seq: None,
        failure_code: None,
        failure_name: None,
        failure_reason: None,
        result_meta: Value::Null,
        name: name.to_owned(),
        status: "running".to_owned(),
        summary,
        args_preview,
        output_preview: String::new(),
        duration_ms: None,
        diff,
        card_kind,
        metadata: args.clone(),
    }
}

fn format_compact_args(args: &Value) -> String {
    if let Some(obj) = args.as_object() {
        let mut parts = Vec::new();
        for (k, v) in obj.iter().take(4) {
            let val_str = match v {
                Value::String(s) => {
                    let first = s.lines().next().unwrap_or("");
                    first.chars().take(60).collect::<String>()
                }
                other => other.to_string().chars().take(60).collect(),
            };
            parts.push(format!("{k}={val_str}"));
        }
        return parts.join(" · ");
    }
    args.to_string().chars().take(120).collect()
}

fn format_tool_output(data: &Value) -> String {
    if let Some(text) = data.get("output").or_else(|| data.get("text")).and_then(Value::as_str) {
        return text.to_owned();
    }
    if let Some(content) = data.get("content").and_then(Value::as_array) {
        let joined: Vec<&str> = content
            .iter()
            .filter_map(|p| p.get("text").and_then(Value::as_str))
            .collect();
        if !joined.is_empty() {
            return joined.join("\n");
        }
    }
    if let Some(err) = data.get("error").and_then(Value::as_str) {
        return err.to_owned();
    }
    String::new()
}

pub(crate) fn human_prompt(data: &Value) -> Option<&Value> {
    let message = data.get("message").filter(|m| m.is_object()).unwrap_or(data);
    (message["source"]["kind"] == "user"
        && (message["role"].is_null() || message["role"] == "user")
        && (data["source"].is_null() || data["source"]["kind"] == "user"))
        .then_some(message)
}

fn user_attachments(data: &Value) -> Vec<AttachmentRef> {
    data["content"].as_array().into_iter().flatten().filter_map(|part| {
        let image = match part["type"].as_str()? {
            "image" => true,
            "file" => false,
            _ => return None,
        };
        let a = part["attachment"].as_object()?;
        let text = |field: &str| a.get(field).and_then(Value::as_str).unwrap_or_default().to_owned();
        let id = text("attachmentId");
        let name = text("name");
        if id.is_empty() && (image || name.is_empty()) { return None; }
        let dimension = |key: &str| a.get(key)?.as_u64().filter(|&n| image && n > 0);
        let original_dimensions = a.get("originalDimensions").filter(|_| image).and_then(|d| {
            Some((d["width"].as_u64()?, d["height"].as_u64()?))
        });
        Some(AttachmentRef {
            id, name, media_type: text("mediaType"), path: None,
            width: dimension("width"), height: dimension("height"), original_dimensions,
            size_bytes: a.get("bytes").and_then(Value::as_u64).unwrap_or_default(),
        })
    }).collect()
}

fn extract_text_content(data: &Value) -> String {
    if let Some(s) = data.get("text").and_then(Value::as_str) {
        return s.to_owned();
    }
    if let Some(s) = data.get("content").and_then(Value::as_str) {
        return s.to_owned();
    }
    if let Some(parts) = data.get("content").and_then(Value::as_array) {
        let mut out = String::new();
        for p in parts {
            if p.get("type").and_then(Value::as_str) == Some("text")
                && let Some(t) = p.get("text").and_then(Value::as_str)
            {
                out.push_str(t);
            }
        }
        return out;
    }
    String::new()
}

// A block-end can be the only text, or replace a partial delta. Keep offsets
// into the displayed text so a live snapshot needn't copy a second full body.
#[derive(Debug, Default, Clone)]
struct ReasoningBlocks(Vec<ReasoningSpan>);

#[derive(Debug, Clone)]
struct ReasoningSpan {
    index: u64,
    end: usize,
    closed: bool,
}

fn reasoning_part(chunk: &Value) -> Option<&str> {
    match chunk["type"].as_str()? {
        "reasoning-delta" => chunk["text"].as_str().or_else(|| chunk["delta"].as_str()),
        "block-end" if chunk["block"]["type"] == "reasoning" => chunk["block"]["text"].as_str(),
        _ => None,
    }
}

impl ReasoningBlocks {
    fn chunk(&mut self, text: &mut String, chunk: &Value) {
        if let Some(part) = reasoning_part(chunk) {
            self.push(text, chunk["index"].as_u64().unwrap_or_default(), part, chunk["type"] == "block-end");
        }
    }

    fn push(&mut self, text: &mut String, index: u64, part: &str, closed: bool) {
        let Some(i) = self.0.iter().position(|span| span.index == index) else {
            text.push_str(part);
            self.0.push(ReasoningSpan { index, end: text.len(), closed });
            return;
        };
        if self.0[i].closed { return; }
        let end = self.0[i].end;
        let start = if !closed { end } else if i == 0 { 0 } else { self.0[i - 1].end };
        self.0[i].closed = closed;
        text.replace_range(start..end, part);
        for span in &mut self.0[i..] { span.end = span.end - (end - start) + part.len(); }
    }
}

// A settled block supersedes deltas; never append the same text twice. Some
// histories only include the reasoning in the committed attempt's stream.
// Neither replay signatures nor token counts are displayable text.
fn settled_reasoning(data: &Value, body: &Value) -> (Option<String>, Option<u64>) {
    let content = extract_reasoning_content(body);
    let mut count = data["usage"]["reasoningTokens"].as_u64();
    let Some(stream) = data["stream"].as_array() else { return (content, count) };
    if count.is_none() {
        count = stream.iter().rev().find_map(|record| {
            let chunk = &record["chunk"];
            if record["type"] != "chunk" || chunk["type"] != "usage" { return None; }
            chunk["usage"]["reasoningTokens"].as_u64()
        });
    }
    if content.is_some() { return (content, count); }
    let mut text = String::new();
    let mut blocks = ReasoningBlocks::default();
    for record in stream {
        match record["type"].as_str() {
            Some("reasoning-chunks") => {
                let index = record["index"].as_u64().unwrap_or_default();
                if let Some(parts) = record["texts"].as_array() {
                    for part in parts.iter().filter_map(Value::as_str) {
                        blocks.push(&mut text, index, part, false);
                    }
                }
            }
            Some("chunk") => blocks.chunk(&mut text, &record["chunk"]),
            _ => {}
        }
    }
    ((!text.trim().is_empty()).then_some(text), count)
}

fn extract_reasoning_content(data: &Value) -> Option<String> {
    if let Some(s) = data.get("reasoning").and_then(Value::as_str)
        && !s.trim().is_empty()
    {
        return Some(s.to_owned());
    }
    if let Some(parts) = data.get("content").and_then(Value::as_array) {
        let mut out = String::new();
        for p in parts {
            let text = match p["type"].as_str() {
                Some("reasoning") => p["text"].as_str(),
                Some("thinking") => p["thinking"].as_str().or_else(|| p["text"].as_str()),
                _ => None,
            };
            if let Some(t) = text { out.push_str(t); }
        }
        if !out.trim().is_empty() {
            return Some(out);
        }
    }
    None
}

pub fn extract_rich_fences(markdown: &str) -> (Vec<Value>, Vec<String>) {
    let mut ui_blocks = Vec::new();
    let mut app_blocks = Vec::new();
    let mut mode: Option<&str> = None;
    let mut buf = String::new();

    for line in markdown.lines() {
        let trimmed = line.trim();
        if mode.is_none() {
            if trimmed.starts_with("```dsh-ui") {
                mode = Some("ui");
                buf.clear();
            } else if trimmed.starts_with("```dsh-app") {
                mode = Some("app");
                buf.clear();
            }
            continue;
        }
        if trimmed == "```" {
            match mode.take() {
                Some("ui") => {
                    if let Ok(parsed) = serde_json::from_str::<Value>(&buf) {
                        ui_blocks.push(parsed);
                    }
                }
                Some("app") => {
                    app_blocks.push(buf.clone());
                }
                _ => {}
            }
            buf.clear();
        } else {
            buf.push_str(line);
            buf.push('\n');
        }
    }
    (ui_blocks, app_blocks)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn visible_history_uses_origin_not_text_and_retains_the_host_cursor() {
        let mut r = TranscriptReducer::new("s");
        for (i, kind) in ["skill-catalog", "runtime-context", "goal", "agent-message", "reminder",
            "team-message", "user-question-reply", "tool-jobs", "unrecognized"].iter().enumerate() {
            r.apply_durable_event(&json!({"seq":i+1,"type":"user/message","data":{
                "source":{"kind":kind,"rpcId":"wrong"},"role":"user","content":"hidden-context"}})).unwrap();
        }
        r.apply_durable_event(&json!({"seq":10,"type":"user/message","data":{"content":"no origin"}})).unwrap();
        assert_eq!(r.state.cursor, 10);
        assert!(r.state.items.is_empty());
        let literal = "show <system-reminder> as an example";
        r.apply_durable_event(&json!({"seq":11,"type":"user/message","data":{"source":{"kind":"user","rpcId":"mine"},
            "content":[{"type":"text","text":literal},{"type":"image","attachment":{"attachmentId":"img","mediaType":"image/png","bytes":421,"data":"hidden-context"}},
            {"type":"file","attachment":{"name":"notes.md","bytes":23}}]}})).unwrap();
        let item = &r.state.items[0];
        assert_eq!(item.text, literal);
        assert_eq!(item.request_id.as_deref(), Some("mine"));
        assert_eq!(item.attachments[0].size_bytes, 421);
        assert_eq!(item.attachments[1].name, "notes.md");
        assert!(!serde_json::to_string(&r.state).unwrap().contains("hidden-context"));
    }

    #[test]
    fn real_turn_bounds_delivery_order_and_late_descriptions() {
        let mut r = TranscriptReducer::new("session");
        for event in [
            json!({"seq":30,"time":70,"type":"turn/end","data":{"turn":3}}),
            json!({"seq":31,"time":80,"type":"turn/start","data":{"turn":4}}),
            json!({"seq":32,"time":90,"type":"user/message","data":{"source":{"kind":"user","rpcId":"request"},"content":"hi"}}),
            json!({"seq":33,"time":120,"type":"turn/start","data":{"turn":5}}),
            json!({"seq":34,"time":140,"type":"deliverables/presented","data":{"turn":5,"callId":"c","files":[{"path":"a"},{"path":" "},{"path":"bad","description":7},{"path":"b"}]}}),
        ] { r.apply_durable_event(&event).unwrap(); }
        assert_eq!(r.state.items[0].request_id.as_deref(), Some("request"));
        assert_eq!(r.state.turns.len(), 2);
        assert_eq!(r.state.turns[0].end_reason.as_deref(), Some("interrupted"));
        assert_eq!(r.state.turns[0].duration_ms, Some(10));
        assert_eq!(r.state.turns[0].end_seq, None);
        assert!(r.state.artifacts.is_empty());
        r.apply_durable_event(&json!({"seq":35,"time":180,"type":"turn/end","data":{"reason":{"kind":"completed"}}})).unwrap();
        r.apply_durable_event(&json!({"seq":36,"time":190,"type":"deliverables/presented","data":{"turn":5,"callId":"d","files":[{"path":"a","description":" new "}]}})).unwrap();
        assert_eq!(r.state.turns[1].duration_ms, Some(60));
        assert_eq!(r.state.artifacts.len(), 2);
        assert_eq!(r.state.artifacts[0].description.as_deref(), Some("new"));
        assert_eq!(r.state.artifacts[0].end_seq, Some(35));
        assert_eq!(r.state.artifacts[1].id, "art-34-3");
    }

    #[test]
    fn usage_is_inclusive_but_capacity_and_speed_need_measurements() {
        let mut r = TranscriptReducer::new("session");
        r.apply_durable_event(&json!({"seq":1,"type":"user/message","data":{"source":{"kind":"user"},"content":"中文输入"}})).unwrap();
        assert_eq!(r.state.metrics.input_tokens, 0);
        assert_eq!(r.state.metrics.cost_usd, None);
        assert_eq!(r.state.context.max_tokens, 0);
        r.apply_stream_frame(&json!({"type":"chunk","chunk":{"type":"usage","usage":{"inputTokens":10,"cacheReadTokens":20,"cacheWriteTokens":5,"outputTokens":10}}}));
        assert_eq!(r.state.metrics.input_tokens, 35);
        assert!(r.state.metrics.tps_samples.is_empty());
        r.apply_durable_event(&json!({"seq":2,"time":900,"type":"assistant/message","data":{"stream":[{"type":"text-chunks","time0":400}],"usage":{"inputTokens":10,"cacheReadTokens":25,"cacheWriteTokens":15,"outputTokens":25}}})).unwrap();
        assert_eq!(r.state.metrics.input_tokens, 50);
        assert_eq!(r.state.metrics.request_cache_hit_rate, 50.0);
        assert_eq!(r.state.metrics.tps_samples, vec![50.0]);
        assert_eq!(r.state.context.total_tokens, 50);
        r.apply_context_projection(&json!({"contextPressure":{"contextWindow":1000,"pressureTokens":250,"projectedTokens":300},"contextBreakdown":{"messageTokens":120,"toolsTokens":44}}));
        assert_eq!(r.state.context.percent, 30.0);
        assert_eq!(r.state.context.tool_tokens, 44);
        assert_eq!(r.state.context.system_tokens, 0);
    }

    #[test]
    fn signature_requires_matching_visible_pi_ai_text_in_settled_message() {
        let mut r = TranscriptReducer::new("session");
        r.apply_stream_frame(&json!({"type":"start"}));
        let mut event = json!({"seq":1,"type":"assistant/message","data":{"turn":7,"interrupted":true,
            "content":[{"type":"text","text":"Final"}],"message":{"role":"assistant","source":{"kind":"model","model":"m",
            "replayState":{"response":{"kind":"pi-ai","version":2},"blocks":[{"type":"text","textSignature":"{\"id\":\"a\",\"v\":1,\"phase\":\"final_answer\"}"}]}}}}});
        r.apply_durable_event(&event).unwrap();
        let row = &r.state.items[0];
        assert!(row.is_final_answer && row.interrupted && !row.streaming);
        assert_eq!(row.model.as_deref(), Some("m"));
        assert_eq!(row.turn, 7);
        event["seq"] = 2.into();
        event["data"]["content"][0]["text"] = " ".into();
        r.apply_durable_event(&event).unwrap();
        assert!(!r.state.items[1].is_final_answer);
        event["seq"] = 3.into();
        event["data"]["content"] = json!([{"type":"text","text":"visible"},{"type":"text","text":"extra"}]);
        r.apply_durable_event(&event).unwrap();
        assert!(!r.state.items[2].is_final_answer);
    }

    #[test]
    fn reused_call_id_uses_the_source_anchor() {
        let mut r = TranscriptReducer::new("session");
        for seq in [1, 2] {
            r.apply_durable_event(&json!({"seq":seq,"time":seq*100,"type":"tool/call","data":{"callId":"duplicate","name":"read"}})).unwrap();
        }
        r.apply_durable_event(&json!({"seq":3,"time":320,"type":"tool/result","sourceEventSeqs":[1],"data":{"callId":"duplicate","meta":{"file":"a"}}})).unwrap();
        let calls = &r.state.items[0].tools;
        assert_eq!(calls[0].result_meta["file"], "a");
        assert_eq!(calls[0].duration_ms, Some(220));
        assert_eq!(calls[1].status, "running");
        assert_eq!(r.state.trajectory.steps[0].duration_ms, 220);
    }

    #[test]
    fn combines_live_text_and_reasoning_then_replaces_with_settlement() {
        let mut reducer = TranscriptReducer::new("sess-1");
        reducer
            .apply_durable_event(&json!({ "type": "turn/start", "seq": 1, "time": 1000 }))
            .unwrap();
        reducer.apply_stream_frame(&json!({ "type": "start" }));
        reducer.apply_stream_frame(&json!({
            "type": "chunk",
            "chunk": { "type": "reasoning-delta", "text": "Checking files..." }
        }));
        reducer.apply_stream_frame(&json!({
            "type": "chunk",
            "chunk": { "type": "text-delta", "text": "Partial " }
        }));
        assert_eq!(reducer.state.items.len(), 1);
        assert!(reducer.state.items[0].streaming);
        assert_eq!(reducer.state.items[0].reasoning.as_deref(), Some("Checking files..."));

        reducer
            .apply_durable_event(&json!({
                "type": "assistant/message",
                "seq": 2,
                "time": 1500,
                "data": {
                    "content": [{ "type": "text", "text": "Final settled answer." }],
                    "usage": { "inputTokens": 1000, "outputTokens": 200, "cacheReadTokens": 500 }
                }
            }))
            .unwrap();
        assert_eq!(reducer.state.items.len(), 1);
        assert!(!reducer.state.items[0].streaming);
        assert_eq!(reducer.state.items[0].text, "Final settled answer.");
        assert_eq!(reducer.state.metrics.input_tokens, 1500);
        assert_eq!(reducer.state.metrics.cache_hit_rate, 100.0 / 3.0);
    }

    #[test]
    fn host_results_keep_complete_text_and_legacy_failure_flags() {
        let mut r = TranscriptReducer::new("tools");
        let output = format!("{}\nend", "长".repeat(1400));
        for event in [
            json!({"seq":1,"type":"tool/call","data":{"callId":"id","name":"bash","arguments":"{\"command\":\"pwd\"}"}}),
            json!({"seq":2,"type":"tool/result","sourceEventSeqs":[1],"data":{"message":{"toolCallId":"id","content":[{"type":"text","text":output}]}}}),
            json!({"seq":3,"type":"tool/call","data":{"callId":"id","name":"bash"}}),
            json!({"seq":4,"type":"tool/result","sourceEventSeqs":[3],"data":{"message":{"content":[{"type":"tool-result","toolCallId":"id","isError":true,"content":[{"type":"text","text":"failed"}]}]}}}),
        ] { r.apply_durable_event(&event).unwrap(); }
        let calls = &r.state.items[0].tools;
        assert_eq!(calls[0].output_preview, output);
        assert_eq!(calls[0].status, "done");
        assert_eq!(calls[1].output_preview, "failed");
        assert_eq!(calls[1].status, "error");
        assert_eq!(format_tool_output(&json!({"content":[]})), "");
    }

    #[test]
    fn interrupted_question_keeps_error_and_does_not_invent_a_response() {
        let mut r = TranscriptReducer::new("question");
        for event in [
            json!({"seq":7,"type":"tool/call","data":{"callId":"ask-3","name":"ask_user_question"}}),
            json!({"seq":8,"type":"tool/result","data":{"message":{"source":{"callId":"ask-3"},"content":[]},
                "error":{"name":"UserQuestionError","code":"ASK_ABORTED","reason":"interrupted"}}}),
        ] { r.apply_durable_event(&event).unwrap(); }
        let call = &r.state.items[0].tools[0];
        assert_eq!(call.result_seq, Some(8));
        assert_eq!(call.failure_code.as_deref(), Some("ASK_ABORTED"));
        assert_eq!(call.failure_name.as_deref(), Some("UserQuestionError"));
        assert_eq!(call.failure_reason.as_deref(), Some("interrupted"));
        assert_eq!(call.status, "error");
        assert_eq!(call.output_preview, "interrupted");
    }

    #[test]
    fn reasoning_history_uses_committed_runs_without_merging_or_exposing_signatures() {
        let mut r = TranscriptReducer::new("history");
        let stream = json!([
            {"type":"reasoning-chunks","texts":["first", " thought"],"index":0},
            {"type":"chunk","chunk":{"type":"reasoning-delta","text":"!","index":0}},
            {"type":"text-chunks","texts":["answer"]},
            {"type":"chunk","chunk":{"type":"usage","usage":{"reasoningTokens":9}}},
            {"type":"chunk","chunk":{"type":"usage","usage":{"outputTokens":11}}}
        ]);
        for event in [
            json!({"seq":1,"type":"assistant/message","data":{"stream":stream,"usage":{"outputTokens":11},
                "message":{"content":[{"type":"text","text":"answer"}]}}}),
            json!({"seq":2,"type":"assistant/message","data":{"stream":stream,"usage":{"reasoningTokens":12},
                "content":[{"type":"reasoning","text":"final"},{"type":"thinking","thinking":" words","signature":"hidden"}]}}),
            json!({"seq":3,"type":"assistant/message","data":{"message":{"source":{"replayState":{"blocks":[{"type":"reasoning","thinkingSignature":"hidden"}]}},
                "content":[{"type":"reasoning","text":"  "},{"type":"redacted_thinking","data":"hidden"}]}}}),
        ] { r.apply_durable_event(&event).unwrap(); }
        let rows = &r.state.items;
        assert_eq!(rows[0].text, "answer");
        assert_eq!(rows[0].reasoning.as_deref(), Some("first thought!"));
        assert_eq!(rows[0].reasoning_tokens, Some(9));
        assert_eq!(rows[1].reasoning.as_deref(), Some("final words"));
        assert_eq!(rows[1].reasoning_tokens, Some(12));
        assert_eq!(rows[2].reasoning, None);
        assert_eq!(rows[2].reasoning_tokens, None);
    }

    #[test]
    fn reasoning_usage_survives_partial_updates_but_not_retries() {
        let mut r = TranscriptReducer::new("usage");
        let usage = json!({"type":"chunk","chunk":{"type":"usage","usage":{"reasoningTokens":8}}});
        r.apply_stream_frame(&usage);
        r.apply_stream_frame(&json!({"type":"chunk","chunk":{"type":"usage","usage":{"outputTokens":12}}}));
        r.apply_durable_event(&json!({"seq":1,"type":"assistant/message","data":{"usage":{"outputTokens":12}}})).unwrap();
        assert_eq!(r.state.items[0].reasoning_tokens, Some(8));
        r.apply_stream_frame(&usage);
        r.apply_stream_frame(&json!({"type":"chunk","chunk":{"type":"reasoning-delta","text":"failed"}}));
        r.apply_durable_event(&json!({"seq":2,"type":"assistant/attempt","data":{"stream":[]}})).unwrap();
        r.apply_stream_frame(&json!({"type":"start"}));
        r.apply_durable_event(&json!({"seq":3,"type":"assistant/message","data":{"content":[{"type":"text","text":"ok"}]}})).unwrap();
        assert_eq!(r.state.items.len(), 2);
        assert_eq!(r.state.items[1].reasoning, None);
        assert_eq!(r.state.items[1].reasoning_tokens, None);
    }

    #[test]
    fn reasoning_usage_is_optional_and_included_in_output() {
        let mut r = TranscriptReducer::new("usage");
        r.apply_stream_frame(&json!({"type":"chunk","chunk":{"type":"usage","usage":{"outputTokens":12,"reasoningTokens":8}}}));
        assert_eq!(r.state.items[0].reasoning_tokens, Some(8));
        r.apply_durable_event(&json!({"seq":1,"type":"assistant/message","data":{"usage":{"outputTokens":20,"reasoningTokens":12}}})).unwrap();
        assert_eq!(r.state.items[0].reasoning_tokens, Some(12));
        assert_eq!(r.state.metrics.output_tokens, 20);
        r.apply_durable_event(&json!({"seq":2,"type":"assistant/message","data":{"usage":{"outputTokens":3}}})).unwrap();
        assert_eq!(r.state.items[1].reasoning_tokens, None);
    }

    #[test]
    fn joins_tool_call_and_result_and_parses_patch_diffs() {
        let mut reducer = TranscriptReducer::new("sess-2");
        reducer
            .apply_durable_event(&json!({
                "type": "tool/call",
                "seq": 1,
                "time": 100,
                "data": {
                    "callId": "c1",
                    "name": "apply_patch",
                    "args": {
                        "patch": "*** Update File: src/app.ts\n@@ -1,2 +1,2 @@\n-old\n+new\n keep"
                    }
                }
            }))
            .unwrap();
        reducer
            .apply_durable_event(&json!({
                "type": "tool/result",
                "seq": 2,
                "time": 250,
                "data": { "callId": "c1", "output": "patched cleanly" }
            }))
            .unwrap();

        let tool = &reducer.state.items[0].tools[0];
        assert_eq!(tool.status, "done");
        assert_eq!(tool.card_kind, "patch");
        assert_eq!(tool.output_preview, "patched cleanly");
        assert_eq!(tool.diff.len(), 1);
        assert_eq!(tool.diff[0].path, "src/app.ts");
        assert_eq!(tool.diff[0].additions, 1);
        assert_eq!(tool.diff[0].deletions, 1);
        assert_eq!(reducer.state.changes.len(), 1);
    }

    #[test]
    fn rejects_gaps_and_malformed_messages_without_mutating_cursor() {
        let mut reducer = TranscriptReducer::new("sess-3");
        reducer
            .apply_durable_event(&json!({ "type": "turn/start", "seq": 1, "time": 10 }))
            .unwrap();
        assert_eq!(reducer.state.cursor, 1);

        assert!(reducer
            .apply_durable_event(&json!({ "type": "turn/end", "seq": 3, "time": 20 }))
            .is_err());
        assert_eq!(reducer.state.cursor, 1);

        assert!(reducer
            .apply_durable_event(&json!({ "seq": 2 }))
            .is_err());
        assert_eq!(reducer.state.cursor, 1);
    }

    #[test]
    fn filters_trajectory_with_structured_query() {
        let steps = vec![
            TrajectoryStep {
                id: "1".to_owned(),
                turn: 1,
                kind: "tool".to_owned(),
                label: "bash".to_owned(),
                tool: Some("bash".to_owned()),
                status: "error".to_owned(),
                duration_ms: 12_000,
                tokens: 2_000,
                error: Some("failed".to_owned()),
                started_at: 0,
            },
            TrajectoryStep {
                id: "2".to_owned(),
                turn: 2,
                kind: "assistant".to_owned(),
                label: "deepseek-reasoner".to_owned(),
                tool: None,
                status: "done".to_owned(),
                duration_ms: 400,
                tokens: 500,
                error: None,
                started_at: 0,
            },
        ];
        assert_eq!(filter_trajectory_steps(&steps, "tool:bash err: >10s tok>1k").len(), 1);
        assert_eq!(filter_trajectory_steps(&steps, "turn:2 kind:assistant").len(), 1);
    }
}

use super::*;
use anyhow::ensure;
use tokio::time::{Duration, Instant};

impl DshNshService {
    pub(super) async fn subagent_action(&self, action: &str, params: &Value) -> Result<Value> {
        let parent = require_str(params, "parentSessionId")?;
        let child = require_str(params, "childSessionId")?;
        ensure!(parent != child, "subagent/invalid-address");
        let key = (parent.clone(), child.clone());
        if action == "subagents/close" {
            self.subagent_watches.lock().unwrap().remove(&key);
            return Ok(json!({"ok":true}));
        }
        let send = action == "subagents/prompt";
        let text = if send {
            require_str(params, "text")?
        } else {
            String::new()
        };
        let (conn, live) = {
            // Bind a new watch to one Host generation, not a connection retired
            // between reading the connection and registering the watch.
            let guard = self.connection.read().await;
            let conn = guard
                .as_ref()
                .ok_or_else(|| anyhow!("runtime/not-connected"))?
                .clone();
            let mut watches = self.subagent_watches.lock().unwrap();
            let slot = watches.entry(key.clone()).or_default();
            // The Host checks the direct parent and descriptor even for a cold
            // child absent from session/list. Never adopt a generic writer.
            let live = self.watch_address(conn.clone(), slot, TranscriptReducer::new(&child),
                json!({"kind":"subagent","parentSessionId":parent,"childSessionId":child,"mode":"unknown"}));
            (conn, live)
        };
        let deadline = Instant::now() + Duration::from_secs(10);
        let ready = host::wait_for_follow(&live, deadline, |v| v.ready).await;
        {
            let mut watches = self.subagent_watches.lock().unwrap();
            ensure!(
                watches
                    .get(&key)
                    .and_then(Option::as_ref)
                    .is_some_and(|f| Arc::ptr_eq(&f.live, &live)),
                "session/follow-retired"
            );
            if ready.is_err() {
                watches.remove(&key);
            }
        }
        ensure!(ready?, "session/snapshot-pending");
        if action == "subagents/selectModel" {
            let mut request = json!({"childSessionId":child,
                "provider":require_str(params,"provider")?,"model":require_str(params,"model")?});
            if !params["reasoningEffort"].is_null() {
                request["reasoningEffort"] = require_str(params,"reasoningEffort")?.into();
            }
            let receipt = conn.rpc_call("subagents/selectModelByUser", json!({"request":request})).await?;
            let selected = &receipt["selected"];
            let model = require_str(selected,"model")?;
            let provider = require_str(selected,"provider")?;
            let effort = selected["reasoningEffort"].as_str();
            let mut view = live.lock().unwrap();
            view.reducer.state.model.clone_from(&model);
            view.reducer.state.effort = effort.unwrap_or_default().to_owned();
            return Ok(json!({"sessionId":child,"provider":provider,"model":model,
                "effort":effort,"reasoningEffort":effort,"defaultSave":null}));
        }
        let request = match params.get("requestId") {
            Some(_) => require_str(params, "requestId")?,
            None => uuid::Uuid::new_v4().to_string(),
        };
        {
            let mut view = live.lock().unwrap();
            if let Some(error) = &view.failure {
                bail!("{error}");
            }
            if !send
                || !view.inbox.begin(QueuedMessage {
                    id: request.clone(),
                    request_id: request.clone(),
                    inbox_id: None,
                    text: text.clone(),
                    mode: "queue".into(),
                    created_at: now_ms(),
                    slot: None,
                    attachments: vec![],
                    source_kind: "user".into(),
                    failed: false,
                    failure_seq: None,
                })?
            {
                return Ok(serde_json::to_value(view.current().visible())?);
            }
        }
        // Subagent ownership is exclusive. A rejected continuation must never
        // fall back to session/prompt (on either child or parent).
        let result = conn
            .rpc_call(
                "subagents/prompt",
                json!({"request":{
                    "requestId":request, "childSessionId":child, "delivery":"queue",
                    "content":[{"type":"text","text":text}]
                }}),
            )
            .await
            .and_then(|receipt| {
                require_str(&receipt, "messageId")?;
                Ok(receipt)
            });
        let mut view = live.lock().unwrap();
        view.inbox.finish(&request, result)?;
        let transcript = view.current().visible();
        self.emit(ServerEvent::TranscriptUpdated {
            transcript: transcript.clone(),
        });
        Ok(serde_json::to_value(transcript)?)
    }
}

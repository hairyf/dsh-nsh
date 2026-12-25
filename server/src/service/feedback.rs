use super::*;
use crate::types::{FeedbackRating, MessageFeedback, MessageRole, TranscriptItem};

#[cfg(test)]
mod tests;

fn target(item: &TranscriptItem, id: &str) -> bool {
    item.role == MessageRole::Assistant && !item.streaming
        && item.feedback_message_id.as_deref() == Some(id)
}

fn parse_item(value: Value) -> Option<MessageFeedback> {
    let item: MessageFeedback = serde_json::from_value(value).ok()?;
    (!item.message_id.trim().is_empty() && !item.version.trim().is_empty()).then_some(item)
}

// rpc_call unpacked the transport result. Feedback has another, business-level union.
fn accepted(method: &str, mut result: Value) -> Result<Value> {
    if result["ok"] != true {
        let code = result["error"]["code"].as_str().unwrap_or("invalid-response");
        bail!("{method}: {code}");
    }
    Ok(result["value"].take())
}

async fn list(conn: &DshConnection, sid: &str) -> Result<BTreeMap<String, MessageFeedback>> {
    let method = "messageFeedback/list";
    let result = conn.rpc_call(method, json!({"request":{"sessionId":sid}})).await?;
    let mut value = accepted(method, result)?;
    let Some(Value::Array(items)) = value.get_mut("items").map(Value::take) else {
        bail!("messageFeedback/list: missing items");
    };
    Ok(items.into_iter().filter_map(parse_item)
        .map(|item| (item.message_id.clone(), item)).collect())
}

fn receipt(method: &str, request: &Value, result: Value) -> Result<Option<MessageFeedback>> {
    let value = accepted(method, result)?;
    if method == "messageFeedback/delete" {
        if value["absent"] != true {
            bail!("messageFeedback/delete: missing absence confirmation");
        }
        return Ok(None);
    }
    let item = parse_item(value).ok_or_else(|| anyhow!("messageFeedback/put: invalid item"))?;
    if request["messageId"] != item.message_id || request["rating"] != json!(item.rating) {
        bail!("messageFeedback/put: mismatched item");
    }
    Ok(Some(item))
}

impl DshNshService {
    pub(super) async fn message_feedback(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let id = require_str(&params, "messageId")?;
        let op = require_str(&params, "op")?;
        let conn = self.host_connection().await?;
        let live = self.follow.lock().unwrap().as_ref().filter(|f| f.sid == sid)
            .map(|f| f.live.clone()).ok_or_else(|| anyhow!("session/not-following"))?;
        // A list can resume a cold writer. Seed only on explicit menu access,
        // never from sessions/get or a stream frame. Serialize reads with writes.
        let gate = live.lock().unwrap().feedback_loaded.clone();
        let mut loaded = gate.lock().await;
        self.check_follow(&live)?;
        let observed = live.lock().unwrap().reducer.state.items.iter()
            .find(|row| target(row, &id)).ok_or_else(|| anyhow!("messageFeedback: target-not-found"))?
            .feedback.clone();
        let mut conflict = false;
        if op == "ensure" {
            if *loaded {
                return Ok(json!({"ok":true,"value":observed}));
            }
        } else {
            let mut request = json!({"sessionId":sid,"messageId":id,"ifVersion":params["ifVersion"]});
            let method = match op.as_str() {
                "put" => {
                    let rating: FeedbackRating = serde_json::from_value(params["rating"].clone())?;
                    request["rating"] = json!(rating);
                    "messageFeedback/put"
                }
                "delete" => {
                    require_str(&params, "ifVersion")?;
                    "messageFeedback/delete"
                }
                _ => bail!("messageFeedback: unsupported operation"),
            };
            // Never silently upgrade the version the user saw on menu open.
            let version = observed.as_ref().map(|item| &item.version);
            if params.get("ifVersion").is_none() {
                bail!("messageFeedback: missing ifVersion");
            }
            if *loaded && params["ifVersion"] == json!(version) {
                // If the response is lost or malformed, the next access must
                // reconcile rather than trusting the previous cached version.
                *loaded = false;
                let result = conn.rpc_call(method, json!({"request":request})).await?;
                self.check_follow(&live)?;
                if result["ok"] != false || result["error"]["code"] != "version-conflict" {
                    let value = receipt(method, &request, result)?;
                    let mut state = live.lock().unwrap();
                    let row = state.reducer.state.items.iter_mut().find(|row| target(row, &id))
                        .ok_or_else(|| anyhow!("messageFeedback: target-not-found"))?;
                    row.feedback = value.clone();
                    *loaded = true;
                    if self.events_tx.receiver_count() > 0 {
                        self.emit(ServerEvent::TranscriptUpdated { transcript: state.current().visible() });
                    }
                    return Ok(json!({"ok":true,"value":value}));
                }
            }
            conflict = true;
        }

        *loaded = false;
        let items = list(&conn, &sid).await.map_err(|err| if conflict {
            anyhow!("messageFeedback: version-conflict; {err}")
        } else { err })?;
        self.check_follow(&live)?;
        let mut state = live.lock().unwrap();
        for row in &mut state.reducer.state.items {
            if let Some(key) = &row.feedback_message_id {
                row.feedback = items.get(key).cloned();
            }
        }
        *loaded = true;
        if self.events_tx.receiver_count() > 0 {
            self.emit(ServerEvent::TranscriptUpdated { transcript: state.current().visible() });
        }
        let value = items.get(&id);
        if conflict {
            Ok(json!({"ok":false,"error":"version-conflict","value":value}))
        } else {
            Ok(json!({"ok":true,"value":value}))
        }
    }
}

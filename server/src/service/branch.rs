use super::*;
use crate::types::MessageRole;

// messages_api.dart: bumpedForkTitle keeps both the spacing and bracket style.
fn bumped(title: &str) -> String {
    for (open, close) in [('(', ')'), ('（', '）')] {
        if let Some((base, digits)) = title.strip_suffix(close).and_then(|s| s.rsplit_once(open))
            && !digits.is_empty()
            && digits.bytes().all(|b| b.is_ascii_digit())
        {
            let mut carry = true;
            let mut chars: Vec<char> = digits.trim_start_matches('0').chars().collect();
            for digit in chars.iter_mut().rev() {
                if *digit != '9' {
                    *digit = (*digit as u8 + 1) as char;
                    carry = false;
                    break;
                }
                *digit = '0';
            }
            if carry {
                chars.insert(0, '1');
            }
            return format!(
                "{base}{open}{}{close}",
                chars.into_iter().collect::<String>()
            );
        }
    }
    format!("{title} (1)")
}

fn desired_title(source: &str, inherited: Option<&str>, editing: bool) -> Option<String> {
    let source = (!source.trim().is_empty()).then_some(source);
    if editing {
        return source.filter(|s| Some(*s) != inherited).map(str::to_owned);
    }
    let title = inherited.filter(|s| !s.trim().is_empty())?;
    Some(bumped(source.unwrap_or(title)))
}

impl DshNshService {
    pub(super) async fn branch_session(&self, params: Value, rewind: bool) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let source = self.session_summary(&sid)?;
        if source.backend != "dsh" || params.get("turn").is_some() {
            bail!("session/fork-unavailable");
        }
        let mut request = json!({"sessionId":sid});
        let mut prompt = None;
        if rewind || params.get("seq").is_some() {
            let seq = params["seq"]
                .as_u64()
                .ok_or_else(|| anyhow!("session/fork-missing-seq"))?;
            let slot = self.follow.lock().unwrap();
            let active = slot
                .as_ref()
                .filter(|f| f.sid == sid)
                .ok_or_else(|| anyhow!("session/not-following"))?;
            let live = active.live.lock().unwrap();
            let tr = &live.reducer.state;
            if !live.ready || live.failure.is_some() || tr.running {
                bail!("session/fork-not-ready");
            }
            let row = tr
                .items
                .iter()
                .find(|m| m.seq == seq && !m.streaming)
                .ok_or_else(|| anyhow!("session/fork-row-not-loaded"))?;
            if rewind {
                if row.role != MessageRole::User {
                    bail!("session/rewind-not-user");
                }
                prompt = Some(row.text.clone());
            } else if row.role != MessageRole::Assistant {
                bail!("session/fork-not-reply");
            }
            // session-rewind.ts cuts before the entire turn, including earlier
            // steps before a steer. Desktop editing cuts before delivery only.
            let boundary = match params.get("scope").and_then(Value::as_str) {
                Some("turn") if rewind => tr
                    .turns
                    .iter()
                    .rev()
                    .find(|t| t.start_seq <= seq)
                    .filter(|t| t.turn == row.turn && t.end_seq.is_some_and(|end| seq < end))
                    .and_then(|t| t.start_seq.checked_sub(1)),
                None | Some("message") => row.fork_at_seq,
                _ => bail!("session/invalid-fork-scope"),
            }
            .ok_or_else(|| anyhow!("session/fork-unavailable"))?;
            request["atSeq"] = boundary.into();
        }
        let conn = self.host_connection().await?;
        let reply = conn
            .rpc_call("session/fork", json!({"request":request}))
            .await?;
        let child = require_str(&reply, "sessionId")?;
        if child == sid || child.trim().is_empty() {
            bail!("session/invalid-fork-id");
        }

        // Once the host committed a child, never report a cleanup failure as a
        // failed fork. In particular, never touch the source session's inbox.
        let projection = conn
            .rpc_call(
                "session/projections",
                json!({"request":{"sessionId":child}}),
            )
            .await
            .ok();
        let values = projection
            .as_ref()
            .and_then(|v| v.get("values"))
            .filter(|v| v.is_object());
        let mut unknown = values.is_none();
        let mut left = 0;
        if let Some(v) = values {
            for target in ["next-step", "next-turn"] {
                let queue = &v["inbox"][target];
                if queue.is_null() {
                    continue;
                }
                let Some(items) = queue.as_array() else {
                    unknown = true;
                    continue;
                };
                for item in items {
                    let Some(id) = item["id"].as_str().filter(|s| !s.is_empty()) else {
                        unknown = true;
                        continue;
                    };
                    let args = json!({"request":{"sessionId":child,"itemId":id,"action":{"kind":"remove"}}});
                    if let Err(e) = conn.rpc_call("session/updateQueue", args).await
                        && !e.to_string().starts_with(
                            "DSH RPC session/updateQueue session/queue-item-not-found:",
                        )
                    {
                        left += 1;
                    }
                }
            }
        }
        let editing = rewind && params["scope"] != "turn";
        let inherited = values.and_then(|v| v["title"].as_str());
        if let Some(title) = desired_title(&source.title, inherited, editing) {
            let _ = conn
                .rpc_call(
                    "session/rename",
                    json!({"request":{"sessionId":child,"title":title}}),
                )
                .await;
        }
        Ok(
            json!({"id":child,"restoredPrompt":prompt,"leftQueued":left,"queueStateUnknown":unknown}),
        )
    }
}

#[test]
fn branch_title_preserves_delimiters() {
    assert_eq!(bumped("Fix (09)"), "Fix (10)");
    assert_eq!(bumped("任务（99）"), "任务（100）");
    assert_eq!(bumped("Notes"), "Notes (1)");
    assert_eq!(desired_title("Notes", Some("Notes"), true), None);
    assert_eq!(desired_title("Notes", None, true).as_deref(), Some("Notes"));
    assert_eq!(desired_title("Notes", Some(""), false), None);
    assert_eq!(desired_title("", Some("A"), false).as_deref(), Some("A (1)"));
}

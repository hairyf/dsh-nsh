use super::*;
use crate::inject::registry::timeline::shown;

#[cfg(test)]
#[path = "host_tests.rs"]
mod host_tests;

impl DshConnection {
    pub async fn timeline_rpc(&self, endpoint: &str, payload: Value) -> Result<Value> {
        let rpc_id = uuid::Uuid::new_v4().to_string();
        let path = format!("/timeline/{}", endpoint.trim_start_matches('/'));
        let body = json!({
            "type": "client-request",
            "rpcId": rpc_id,
            "method": endpoint,
            "payload": payload
        });
        let resp = self.send_http("POST", &path, Some(body), None).await?;
        let status = resp.status();
        if status != reqwest::StatusCode::OK {
            bail!("DSH /timeline/{endpoint} HTTP {status}");
        }
        let reply: Value = resp.json().await?;
        if reply["type"] != "server-response" || reply["rpcId"] != rpc_id {
            bail!("DSH /timeline/{endpoint}: invalid response envelope or mismatched rpcId");
        }
        let result = &reply["result"];
        match result["ok"].as_bool() {
            Some(true) => result
                .get("value")
                .cloned()
                .ok_or_else(|| anyhow!("DSH /timeline/{endpoint} missing value")),
            Some(false) => bail!(
                "DSH /timeline/{endpoint} {}: {}",
                result["error"]["code"].as_str().unwrap_or("error"),
                result["error"]["message"]
                    .as_str()
                    .unwrap_or("request rejected")
            ),
            None => bail!("DSH /timeline/{endpoint} malformed result"),
        }
    }
}

fn priority(input: &Value) -> Result<Value> {
    match input.get("priority") {
        Some(Value::Null) => Ok(Value::Null),
        Some(v) if v.as_u64().is_some_and(|n| n <= 3) => Ok(json!(format!("P{v}"))),
        Some(v) if matches!(v.as_str(), Some("P0" | "P1" | "P2" | "P3")) => Ok(v.clone()),
        _ => bail!("timeline/priority requires P0–P3 or null"),
    }
}

async fn edit(conn: &DshConnection, payload: Value) -> Result<Value> {
    let action = require_str(&payload, "action")?;
    let result = conn.timeline_rpc("edit", payload.clone()).await?;
    let valid = match action.as_str() {
        "remove" => result["removed"].is_boolean() && result["notified"].is_boolean(),
        "import" => {
            result["tree"].is_string()
                && result["reused"].is_boolean()
                && result["notified"].is_boolean()
        }
        "control" | "annotate" => {
            let note = &result["annotation"];
            let pending = action == "control" && result["dispatch"] == false;
            (action == "annotate" || result["dispatch"].is_boolean())
                && result.get("context").is_some()
                && note["id"].is_string()
                && note["text"].is_string()
                && note.get("reply").is_some()
                && (pending
                    || (note["id"] == payload["id"]
                        && note["target"] == payload["target"]
                        && note["text"].as_str() == payload["text"].as_str().map(str::trim)))
        }
        "priority" | "delivery" => true,
        _ => false,
    };
    if !valid || result["action"] != action {
        bail!("invalid timeline/edit {action} receipt");
    }
    Ok(result)
}

impl DshNshService {
    pub(super) async fn edit_timeline(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let session = self.session_summary(&sid)?;
        if session.backend != "dsh" {
            bail!("timeline/edit requires a DSH session");
        }
        let conn = self.host_connection().await?;
        let observed = self.session_watch(&sid).and_then(|live| {
            let live = live.lock().unwrap();
            if live.ready {
                live.reducer.state.timeline.active_plan_id.clone()
            } else {
                None
            }
        });
        let result = self
            .edit_timeline_host(&conn, session, params, observed)
            .await;
        let _lease = self.current_connection(&conn).await?;
        result
    }

    async fn edit_timeline_host(
        &self,
        conn: &DshConnection,
        session: SessionSummary,
        params: Value,
        observed: Option<String>,
    ) -> Result<Value> {
        let action = require_str(&params, "action")?;
        // Explicit protocol operations own their delivery. Panel actions below also
        // notify the agent, like dsh-Go's TimelineActions.
        if matches!(action.as_str(), "control" | "delivery" | "import")
            || (action == "annotate" && params.get("target").is_some())
        {
            return edit(conn, params).await;
        }
        if !matches!(
            action.as_str(),
            "priority" | "remove" | "pause" | "resume" | "annotate"
        ) {
            bail!("unsupported timeline action: {action}");
        }
        let sid = session.id.clone();
        let tree = if params.get("tree").is_some() {
            require_str(&params, "tree")?
        } else if let Some(tree) = observed {
            tree
        } else {
            let projection = conn
                .rpc_call("session/projections", json!({"request":{"sessionId":sid}}))
                .await?;
            let tree = shown(&projection["values"]["timeline"])
                .ok_or_else(|| anyhow!("timeline/no-active-tree"))?;
            require_str(tree, "id")?
        };
        let task_key = if params.get("task").is_some() {
            "task"
        } else {
            "taskId"
        };
        if action == "priority" {
            let task = require_str(&params, task_key)?;
            return edit(
                conn,
                json!({"action":"priority","sessionId":sid,"tree":tree,"task":task,
                "priority":priority(&params)?}),
            )
            .await;
        }
        if action == "remove" {
            let mut body = json!({"action":"remove","sessionId":sid,"tree":tree});
            if let Some(draft) = params.get("draft") {
                body["draft"] = draft.clone();
            }
            return edit(conn, body).await;
        }
        let target = if params.get(task_key).is_some() {
            json!({"kind":"task","tree":tree,"task":require_str(&params,task_key)?})
        } else {
            json!({"kind":"tree","tree":tree})
        };
        let zh = self.settings().lang == "zh-CN";
        let id = uuid::Uuid::new_v4().to_string();
        let control = action != "annotate";
        let body = if control {
            let text = match (action.as_str(), zh) {
                ("pause", true) => {
                    "请在安全节点暂停此范围内进行中或待开始的任务，并记录原因。保留已保存的进度和现有阻塞状态。如果还有用户要求的其他工作，请继续处理，否则结束本轮。"
                }
                ("pause", false) => {
                    "At a safe checkpoint, pause active and pending tasks in this scope and record why. Keep saved progress and existing blockers. Continue other requested work if any, or finish the turn."
                }
                (_, true) => {
                    "继续所选范围内的任务，保留进度。先检查阻塞依赖，再将可执行叶任务设为进行中。"
                }
                (_, false) => {
                    "Continue the selected work, preserving progress. Check blocked dependencies and activate an eligible leaf before working."
                }
            };
            json!({"action":"control","sessionId":sid,"target":target,"id":id,"intent":action,"text":text})
        } else {
            let text = require_str(&params, "note")?;
            json!({"action":"annotate","sessionId":sid,"target":target,"id":id,"text":text.trim()})
        };
        let saved = edit(conn, body).await?;
        if saved["dispatch"] == false || !saved["annotation"]["reply"].is_null() {
            return Ok(saved);
        }
        drop(self.current_connection(conn).await?);
        let message = prompt(&saved, zh);
        let sent = self
            .prompt_host_session(session, &message, "now", &[], Some(&id))
            .await;
        // A lost response is not evidence the message failed to reach the agent.
        if control {
            let delivery = if sent.is_ok() { "accepted" } else { "unknown" };
            if let Err(error) = edit(
                conn,
                json!({"action":"delivery","sessionId":sid,"id":id,"delivery":delivery}),
            )
            .await
            {
                let reason = sent.err().map(|e| e.to_string()).unwrap_or_default();
                bail!(
                    "timeline/saved: prompt {delivery} {reason}; delivery update failed: {error}"
                );
            }
        }
        if let Err(error) = sent {
            bail!("timeline/saved: prompt delivery unknown: {error}");
        }
        Ok(saved)
    }
}

fn prompt(saved: &Value, zh: bool) -> String {
    let note = &saved["annotation"];
    let context = &saved["context"];
    let target = &note["target"];
    let text = note["text"].as_str().unwrap_or_default();
    let mut lines = vec![if zh { "时间线" } else { "Timeline" }.to_owned()];
    if let Some(task) = target["task"].as_str() {
        lines.push(format!(
            "{}: {} ({task})",
            if zh { "任务" } else { "Task" },
            context["taskTitle"].as_str().unwrap_or_default()
        ));
    }
    lines.push(format!(
        "{}: {} ({})",
        if zh { "计划" } else { "Plan" },
        context["treeTitle"].as_str().unwrap_or_default(),
        target["tree"].as_str().unwrap_or_default()
    ));
    lines.push(format!(
        "{}: {}",
        if zh {
            "回复引用"
        } else {
            "Reply reference"
        },
        note["id"].as_str().unwrap_or_default()
    ));
    let body = match (saved["action"] == "control", zh) {
        (true, true) => format!(
            "{text}\n记录任务状态的变化，再使用回复引用通过 timeline_reply 说明结果或阻碍。"
        ),
        (true, false) => format!(
            "{text}\nRecord any task state changes. Use the reply reference with timeline_reply to report the outcome or blocker."
        ),
        (false, true) => format!(
            "请在安全节点处理用户留言，使用回复引用通过 timeline_reply 保存结果，然后继续当前工作。\n\n用户留言:\n{text}"
        ),
        (false, false) => format!(
            "At a safe checkpoint, address the user’s message. Save the outcome with timeline_reply using the reply reference, then continue ongoing work.\n\nUser note:\n{text}"
        ),
    };
    format!("{}\n\n{body}", lines.join("\n"))
}

use super::*;
use crate::types::{TimelineState, TimelineTask};

fn shown(view: &Value) -> Option<&Value> {
    let trees = rows(&view["trees"]);
    trees
        .iter()
        .find(|t| t["id"] == view["activeTreeId"])
        .or_else(|| trees.last())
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
    pub(super) async fn edit_timeline_host(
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

pub(super) fn snapshot(state: &mut TimelineState, view: &Value) {
    // Import preparation is private to the projection and absent from its wire view.
    let prepared = state.projection["prepared"].take();
    state.projection = json!({"trees":rows(&view["trees"]),"reports":rows(&view["reports"]),
        "activeTreeId":view["activeTreeId"],"prepared":prepared});
    render(state);
}

pub(super) fn event(state: &mut TimelineState, kind: &str, data: &Value) {
    if state.projection.is_null() {
        snapshot(state, &Value::Null);
    }
    let view = &mut state.projection;
    let trees = view["trees"].as_array_mut().unwrap();
    match kind {
        "plugin:timeline/import" if data["prepared"] == true => view["prepared"] = data.clone(),
        "plugin:timeline/tree" | "plugin:timeline/import" | "plugin:timeline/import-ready" => {
            let tree = if kind == "plugin:timeline/import-ready" {
                if !data["callId"].is_string() || view["prepared"]["callId"] != data["callId"] {
                    return;
                }
                view["prepared"].take()["tree"].clone()
            } else {
                data["tree"].clone()
            };
            if !tree["id"].is_string() || !tree["tasks"].is_array() {
                return;
            }
            view["activeTreeId"] = tree["id"].clone();
            let trees = view["trees"].as_array_mut().unwrap();
            if let Some(old) = trees.iter_mut().find(|t| t["id"] == tree["id"]) {
                if kind == "plugin:timeline/tree" {
                    *old = tree;
                }
            } else {
                trees.push(tree);
            }
        }
        "plugin:timeline/select" => {
            if trees.iter().any(|t| t["id"] == data["treeId"]) {
                view["activeTreeId"] = data["treeId"].clone();
            }
        }
        "plugin:timeline/remove" => {
            let Some(i) = trees.iter().position(|t| t["id"] == data["treeId"]) else {
                return;
            };
            trees.remove(i);
            let next = trees
                .get(i)
                .or_else(|| trees.last())
                .map(|t| t["id"].clone())
                .unwrap_or_default();
            if view["activeTreeId"] == data["treeId"] {
                view["activeTreeId"] = next;
            }
        }
        "plugin:timeline/priority" => {
            let Some(tree) = trees.iter_mut().find(|t| t["id"] == data["treeId"]) else {
                return;
            };
            let Some(tasks) = tree["tasks"].as_array_mut() else {
                return;
            };
            if let Some(task) = tasks
                .iter_mut()
                .find(|t| t["id"] == data["taskId"] && t["status"] != "retired")
            {
                task["priority"] = data["priority"].clone();
                task["updatedAt"] = data["createdAt"].clone();
            }
        }
        "plugin:timeline/report" => {
            let report = &data["report"];
            let Some(end) = report["end"].as_u64() else {
                return;
            };
            if report["start"].as_u64().is_none_or(|start| start > end) {
                return;
            }
            let reports = view["reports"].as_array_mut().unwrap();
            let newest = reports
                .iter()
                .filter(|r| r["level"] == 0)
                .filter_map(|r| r["end"].as_u64())
                .fold(end, u64::max);
            let cutoff = newest.saturating_sub(7 * 24 * 60 * 60 * 1000);
            reports.retain(|r| {
                r["id"] != report["id"] && r["end"].as_u64().is_some_and(|at| at >= cutoff)
            });
            reports.push(report.clone());
            let excess = reports.len().saturating_sub(5 * 7 * 24 * 60);
            reports.drain(..excess);
        }
        _ => return,
    }
    render(state);
}

fn render(state: &mut TimelineState) {
    let view = &state.projection;
    state.reports = rows(&view["reports"])
        .iter()
        .map(|report| {
            ["progress", "uncertainties", "userActions"]
                .iter()
                .flat_map(|k| rows(&report["summary"][*k]))
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join("\n")
        })
        .filter(|s| !s.is_empty())
        .collect();
    let tree = shown(view).unwrap_or(&Value::Null);
    state.active_plan_id = tree["id"].as_str().map(str::to_owned);
    state.plan_title = tree["title"].as_str().unwrap_or_default().into();
    let tasks = rows(&tree["tasks"]);
    let mut children = BTreeMap::new();
    for task in tasks.iter().filter(|t| t["status"] != "retired") {
        children
            .entry(task["parent"].as_str())
            .or_insert_with(Vec::new)
            .push(task);
    }
    let mut statuses = BTreeMap::new();
    let (progress, status) = measure(None, &mut children, &mut statuses);
    state.paused = status == "paused";
    state.progress_percent = if status == "done" {
        100
    } else if progress <= 0.0 {
        0
    } else {
        (progress * 100.0).floor().clamp(1.0, 99.0) as u8
    };
    state.tasks = tasks
        .iter()
        .filter_map(|task| {
            let id = task["id"].as_str()?;
            Some(TimelineTask {
                id: id.into(),
                title: task["title"].as_str()?.into(),
                status: statuses
                    .get(id)
                    .copied()
                    .unwrap_or(task["status"].as_str()?)
                    .into(),
                priority: task["priority"]
                    .as_str()
                    .and_then(|p| p.strip_prefix('P')?.parse::<u8>().ok())
                    .filter(|p| *p <= 3),
                note: task["note"].as_str().unwrap_or_default().into(),
                parent_id: task["parent"].as_str().map(str::to_owned),
                updated_at: task["updatedAt"].as_u64().unwrap_or_default(),
            })
        })
        .filter(|t| t.status != "retired")
        .collect();
}

// Groups are weighted by their immediate children, not by descendant count.
fn measure<'a>(
    parent: Option<&'a str>,
    children: &mut BTreeMap<Option<&'a str>, Vec<&'a Value>>,
    statuses: &mut BTreeMap<&'a str, &'a str>,
) -> (f64, &'a str) {
    let Some(tasks) = children.remove(&parent) else {
        return (0.0, "pending");
    };
    let weight = |t: &Value| t["timeShare"].as_f64().filter(|n| *n > 0.0).unwrap_or(1.0);
    let largest = tasks.iter().map(|t| weight(t)).fold(0.0, f64::max);
    let (mut total, mut sum) = (0.0, 0.0);
    let order = ["done", "pending", "paused", "blocked", "active"];
    let mut rank = 0;
    for task in tasks {
        let Some(id) = task["id"].as_str() else {
            continue;
        };
        let (fraction, status) = if children.contains_key(&Some(id)) {
            measure(Some(id), children, statuses)
        } else {
            let status = task["status"].as_str().unwrap_or("pending");
            let done = task["done"][0].as_f64().unwrap_or_default();
            let steps = task["done"][1].as_f64().filter(|n| *n > 0.0).unwrap_or(1.0);
            (if status == "done" { 1.0 } else { done / steps }, status)
        };
        statuses.insert(id, status);
        rank = rank.max(order.iter().position(|s| *s == status).unwrap_or(1));
        total += weight(task) / largest;
        sum += weight(task) / largest * fraction;
    }
    if total == 0.0 {
        return (0.0, "pending");
    }
    (
        if rank == 0 {
            1.0
        } else {
            (sum / total).clamp(0.0, 0.9999)
        },
        order[rank],
    )
}

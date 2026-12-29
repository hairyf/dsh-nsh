//! Mutations return Host receipts. Only session/follow projects the resulting state.
use super::*;
use crate::types::{GoalState, TeamTask, TodoItem};

#[cfg(test)]
mod tests;
mod timeline;

impl DshNshService {
    pub(super) async fn control(&self, action: &str, params: Value) -> Result<Value> {
        if action == "todos/set" {
            bail!("todos/read-only: the Host exposes todo/write only as an agent tool");
        }
        let sid = require_str(&params, "sessionId")?;
        let session = self.session_summary(&sid)?;
        if session.backend != "dsh" {
            bail!("{action} requires a DSH session");
        }
        let conn = self.host_connection().await?;
        let live = self
            .follow
            .lock()
            .unwrap()
            .as_ref()
            .filter(|f| f.sid == sid)
            .map(|f| f.live.clone());
        let observed = live.and_then(|live| {
            let v = live.lock().unwrap();
            let state = &v.reducer.state;
            v.ready
                .then(|| (state.goal.clone(), state.timeline.active_plan_id.clone()))
        });
        match action {
            "goal/set" => goal(&conn, &sid, &params, observed.map(|o| o.0)).await,
            "timeline/edit" => {
                self.edit_timeline_host(&conn, session, params, observed.and_then(|o| o.1))
                    .await
            }
            "team/update" => {
                let enabled = params["enabled"]
                    .as_bool()
                    .ok_or_else(|| anyhow!("team/update requires enabled"))?;
                let result = conn
                    .rpc_call(
                        "agentTeams/setEnabled",
                        json!({"agentId":sid,"enabled":enabled}),
                    )
                    .await?;
                if !result.is_null() {
                    bail!("invalid agentTeams/setEnabled response");
                }
                let saved = save_team_default(&conn, enabled).await.is_ok();
                Ok(json!({"ok":true,"defaultSaved":saved}))
            }
            _ => bail!("unsupported control: {action}"),
        }
    }
}

async fn save_team_default(conn: &DshConnection, enabled: bool) -> Result<()> {
    let settings = conn.rpc_call("settings/describe", json!({})).await?;
    let view = settings["namespaces"]
        .as_array()
        .and_then(|rows| rows.iter().find(|row| row["ns"] == "agent-team"))
        .ok_or_else(|| anyhow!("agent-team settings unavailable"))?;
    if view["value"]["defaultEnabled"] == enabled {
        return Ok(());
    }
    let revision = view["revision"]
        .as_u64()
        .ok_or_else(|| anyhow!("missing agent-team settings revision"))?;
    let result = conn
        .rpc_call(
            "settings/mutate",
            json!({"ns":"agent-team","expectedRevision":revision,
                "ops":[{"op":"set","path":["defaultEnabled"],"value":enabled}]}),
        )
        .await?;
    anyhow::ensure!(result["value"]["defaultEnabled"] == enabled);
    Ok(())
}

fn goal_ref(value: &Value) -> Result<Value> {
    let id = require_str(value, "id")?;
    let revision = value["revision"]
        .as_u64()
        .filter(|n| *n > 0 && *n < u64::MAX)
        .ok_or_else(|| anyhow!("goal requires a positive revision"))?;
    Ok(json!({"id":id,"revision":revision}))
}

async fn goal(
    conn: &DshConnection,
    sid: &str,
    params: &Value,
    observed: Option<GoalState>,
) -> Result<Value> {
    let mut op = match params.get("action") {
        Some(value) => value
            .as_str()
            .ok_or_else(|| anyhow!("invalid goal action"))?,
        None if params["active"] == false => "clear",
        None if params.get("objective").is_some() || params.get("maxGoalRounds").is_some() => "set",
        None if params["paused"] == true => "pause",
        None if params["paused"] == false => "resume",
        _ => bail!("missing goal action"),
    };
    if !matches!(
        op,
        "set" | "create" | "edit" | "pause" | "resume" | "clear" | "complete"
    ) {
        bail!("unsupported goal action: {op}");
    }
    // Do not replace a supplied or displayed revision with a fresher one on conflict.
    let mut args = json!({"agentId":sid});
    if op != "create" {
        let current = if let Some(reference) = params.get("ref") {
            goal_ref(reference)?
        } else if !params["id"].is_null() || !params["revision"].is_null() {
            goal_ref(params)?
        } else if op == "set" && params.get("id").is_some() && params.get("revision").is_some() {
            // The panel explicitly observed no goal. Do not overwrite a concurrent create.
            Value::Null
        } else if let Some(view) = observed.filter(|g| g.id.is_some()) {
            serde_json::to_value(view)?
        } else {
            conn.rpc_call("goals/get", args.clone()).await?
        };
        if op == "set" {
            op = if current.is_null() || current["phase"] == "complete" {
                "create"
            } else {
                "edit"
            };
        }
        if op != "create" {
            if current.is_null() {
                bail!("goal/not-found");
            }
            args["ref"] = goal_ref(&current)?;
        }
    }
    if matches!(op, "create" | "edit") {
        let mut request = json!({});
        if op == "create" || params.get("objective").is_some() {
            request["objective"] = json!(require_str(params, "objective")?.trim());
        }
        if let Some(rounds) = params.get("maxGoalRounds") {
            if !rounds.as_u64().is_some_and(|n| n > 0) {
                bail!("invalid maxGoalRounds");
            }
            request["maxGoalRounds"] = rounds.clone();
        }
        if request == json!({}) {
            bail!("goal edit requires objective or maxGoalRounds");
        }
        args["request"] = request;
    }
    let expected = args["ref"].clone();
    let result = conn.rpc_call(&format!("goals/{op}"), args).await?;
    if op == "create" {
        goal_ref(&result["ref"])?;
    } else {
        let actual = goal_ref(&result)?;
        if actual["id"] != expected["id"]
            || actual["revision"] != expected["revision"].as_u64().unwrap() + 1
        {
            bail!("goals/{op} returned a different goal or revision");
        }
        if op != "clear" {
            require_str(&result, "objective")?;
            require_str(&result, "phase")?;
        }
    }
    Ok(result)
}

fn project_goal(data: &Value) -> GoalState {
    let goal = &data["goal"];
    let Some(phase) = goal["phase"].as_str() else {
        return GoalState::default();
    };
    GoalState {
        id: goal["id"].as_str().map(str::to_owned),
        revision: goal["revision"].as_u64(),
        active: phase != "complete",
        paused: matches!(phase, "paused" | "blocked")
            || (phase == "active" && data["activation"] == "disarmed"),
        objective: goal["objective"].as_str().unwrap_or_default().to_owned(),
        phase: phase.to_owned(),
        updated_at: data["updatedAt"].as_u64().unwrap_or_default(),
    }
}

fn rows(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn todos(value: &Value) -> Vec<TodoItem> {
    rows(value)
        .iter()
        .enumerate()
        .filter_map(|(i, item)| {
            Some(TodoItem {
                id: format!("todo-{}", i + 1),
                title: item["content"].as_str()?.into(),
                status: item["status"].as_str()?.into(),
            })
        })
        .collect()
}

fn team_task(value: &Value) -> Option<TeamTask> {
    if value["status"] == "deleted" {
        return None;
    }
    let warnings = rows(&value["writeScopeWarnings"])
        .iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join("\n");
    Some(TeamTask {
        id: value["id"].as_str()?.into(),
        title: value["subject"].as_str()?.into(),
        status: value["status"].as_str()?.into(),
        assignee: value["ownerName"]
            .as_str()
            .or_else(|| value["ownerId"].as_str())
            .map(str::to_owned),
        depends_on: rows(&value["blockedBy"])
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
        conflict_warning: (!warnings.is_empty()).then_some(warnings),
    })
}

// Activation is process-local; a late edge must not rearm another goal or revision.
pub(super) fn host_event(state: &mut TranscriptState, event: &Value) -> bool {
    let payload = &event["args"][0];
    let changed = &payload["goal"];
    let goal = &mut state.goal;
    let (Some(id), Some(revision)) = (goal.id.as_deref(), goal.revision) else {
        return false;
    };
    if event["type"] != "emit"
        || event["event"] != "goal/activation-changed"
        || payload["sessionId"] != state.session_id
        || goal.phase != "active"
        || changed["id"] != id
        || changed["revision"].as_u64() != Some(revision)
    {
        return false;
    }
    goal.paused = match changed["activation"].as_str() {
        Some("armed") => false,
        Some("disarmed") => true,
        _ => return false,
    };
    true
}

pub(super) fn apply_event(state: &mut TranscriptState, event: &Value) {
    let data = &event["data"];
    match event["type"].as_str().unwrap_or_default() {
        "goal/change" => state.goal = project_goal(data),
        "todo/write" => state.todos = todos(&data["todos"]),
        "team/mode" => {
            if let Some(enabled) = data["enabled"].as_bool() {
                state.team.enabled = enabled;
            }
        }
        "team/task" if data["version"] == 2 && data["teamId"] == state.session_id => {
            let task = &data["task"];
            let board = &mut state.team.tasks;
            if task["status"] == "deleted" {
                board.retain(|item| task["id"] != item.id);
            } else if let Some(updated) = team_task(task) {
                if let Some(old) = board.iter_mut().find(|item| item.id == updated.id) {
                    *old = updated;
                } else {
                    board.push(updated);
                }
            }
        }
        kind if kind.starts_with("plugin:timeline/")
            && event["ignorable"] == true
            && data["version"] == 1
            && data["sessionId"] == state.session_id =>
        {
            timeline::event(&mut state.timeline, kind, data);
        }
        _ => {}
    }
}

pub(super) fn apply_snapshot(state: &mut TranscriptState, snapshot: &Value) {
    let projection = &snapshot["projections"];
    let values = &projection["values"];
    if let Some(goal) = values.get("goal") {
        state.goal = project_goal(goal);
    }
    if let Some(items) = values.get("todos") {
        state.todos = todos(items);
    }
    if let Some(team) = values.get("agentTeam") {
        state.team.enabled = team["enabled"] == true;
        state.team.tasks = rows(&team["tasks"]).iter().filter_map(team_task).collect();
    }
    if let Some(view) = values.get("timeline") {
        timeline::snapshot(&mut state.timeline, view);
    }
    // The bounded record list has already been folded. Replay only overrides newer
    // than this projection, without resetting domains omitted by the Host.
    let Some(seq) = projection["asOfSeq"].as_u64() else {
        return;
    };
    let mut later: Vec<_> = rows(&snapshot["records"])
        .iter()
        .map(|r| &r["event"])
        .filter(|e| e["seq"].as_u64().is_some_and(|s| s > seq))
        .collect();
    later.sort_by_key(|e| e["seq"].as_u64());
    for event in later {
        let key = match event["type"].as_str().unwrap_or_default() {
            "goal/change" => "goal",
            "todo/write" => "todos",
            "team/mode" | "team/task" => "agentTeam",
            kind if kind.starts_with("plugin:timeline/") => "timeline",
            _ => continue,
        };
        if values.get(key).is_some() {
            apply_event(state, event);
        }
    }
}

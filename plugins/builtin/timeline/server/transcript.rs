use crate::types::{TimelineState, TimelineTask, TranscriptState};
use serde_json::{Value, json};
use std::collections::BTreeMap;

fn rows(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

pub(crate) fn tool_card(name: &str) -> Option<(&'static str, &'static str)> {
    matches!(name, "timeline_tasks" | "timeline_tree")
        .then_some(("timeline", "Update task timeline"))
}

pub(crate) fn shown(view: &Value) -> Option<&Value> {
    let trees = rows(&view["trees"]);
    trees
        .iter()
        .find(|t| t["id"] == view["activeTreeId"])
        .or_else(|| trees.last())
}

// Legacy hosts sent flat task updates instead of the versioned tree projection.
pub(crate) fn apply_legacy(transcript: &mut TranscriptState, data: &Value, ts: u64) {
    if let Some(session) = data["sessionId"].as_str()
        && session != transcript.session_id
    {
        return;
    }
    let state = &mut transcript.timeline;
    if let Some(title) = data.get("title").and_then(Value::as_str) {
        state.plan_title = title.to_owned();
    }
    if let Some(id) = data.get("treeId").and_then(Value::as_str) {
        state.active_plan_id = Some(id.to_owned());
    }
    if let Some(paused) = data.get("paused").and_then(Value::as_bool) {
        state.paused = paused;
    }
    if let Some(tasks) = data.get("tasks").and_then(Value::as_array) {
        state.tasks = tasks
            .iter()
            .enumerate()
            .map(|(i, t)| TimelineTask {
                id: t
                    .get("id")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("task-{}", i + 1)),
                title: t
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned(),
                status: t
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("pending")
                    .to_owned(),
                priority: t
                    .get("priority")
                    .and_then(Value::as_u64)
                    .filter(|n| *n <= 3)
                    .map(|n| n as u8),
                note: t
                    .get("note")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned(),
                parent_id: t.get("parentId").and_then(Value::as_str).map(str::to_owned),
                updated_at: ts,
            })
            .collect();
        let total = state.tasks.len().max(1);
        let done = state
            .tasks
            .iter()
            .filter(|t| t.status == "done" || t.status == "completed")
            .count();
        state.progress_percent = ((done * 100) / total) as u8;
    }
}

pub(crate) fn apply_event(state: &mut TranscriptState, event: &Value) {
    let data = &event["data"];
    if event["ignorable"] == true && data["version"] == 1 && data["sessionId"] == state.session_id {
        apply_tree_event(
            &mut state.timeline,
            event["type"].as_str().unwrap_or_default(),
            data,
        );
    }
}

pub(crate) fn snapshot(state: &mut TimelineState, view: &Value) {
    // Import preparation is private to the projection and absent from its wire view.
    let prepared = state.projection["prepared"].take();
    state.projection = json!({"trees":rows(&view["trees"]),"reports":rows(&view["reports"]),
        "activeTreeId":view["activeTreeId"],"prepared":prepared});
    render(state);
}

fn apply_tree_event(state: &mut TimelineState, kind: &str, data: &Value) {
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

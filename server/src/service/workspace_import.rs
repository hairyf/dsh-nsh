//! Local native bridge only. Preview never registers a project or starts a second kernel.
use super::DshNshService;
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::Read,
    path::{Path, PathBuf},
};

mod logs;
#[cfg(test)]
mod tests;

struct Row {
    name: String,
    path: String,
    exists: bool,
    missing: bool,
    sessions: Vec<String>,
}

pub(super) struct Plan {
    token: String,
    source: PathBuf,
    rows: Vec<Row>,
    logs: BTreeMap<String, logs::Log>,
    children: BTreeMap<String, Vec<String>>,
}

fn local(path: &str) -> bool {
    Path::new(path).is_absolute()
        && !path.starts_with("//")
        && !path.starts_with(r"\\")
        && !Path::new(path)
            .components()
            .any(|c| c == std::path::Component::ParentDir)
        && !path.replace('\\', "/").contains("/dsh-nsh/ssh-projects/")
}

fn path_key(path: &str) -> String {
    #[cfg(windows)]
    let path = path.replace('\\', "/").to_lowercase();
    path.trim_end_matches('/').to_owned()
}

fn registry(source: &Path) -> Result<Vec<(String, String)>> {
    let path = source.join("storages/workspace.json");
    if !path.try_exists()? {
        return Ok(vec![]);
    }
    let file = logs::open(&path).context("import/invalid-registry")?;
    let index: Value = serde_json::from_reader(file.take(16 * 1024 * 1024))?;
    let table = index["tables"]["workspaces"]
        .as_object()
        .context("import/invalid-registry")?;
    let order = index["global"]["workspaceIds"]
        .as_array()
        .context("import/invalid-registry")?;
    Ok(order
        .iter()
        .filter_map(|id| {
            let row = table.get(id.as_str()?)?;
            let path = row["path"].as_str()?;
            if !local(path) || row["execHostId"].is_string() {
                return None;
            }
            Some((
                path.to_owned(),
                row["title"].as_str().unwrap_or("").to_owned(),
            ))
        })
        .collect())
}

impl Plan {
    fn scan(
        source: PathBuf,
        target: &Path,
        existing: BTreeSet<String>,
        occupied: BTreeSet<String>,
    ) -> Result<Self> {
        ensure!(source.is_absolute() && source.is_dir(), "import/not-found");
        ensure!(
            source.canonicalize()? != target.canonicalize()?,
            "import/same-home"
        );
        let mut plan = Plan {
            token: uuid::Uuid::new_v4().to_string(),
            source,
            rows: vec![],
            logs: BTreeMap::new(),
            children: BTreeMap::new(),
        };
        let mut by_path = BTreeMap::new();
        let mut add = |rows: &mut Vec<Row>, path: String, title: String| {
            let key = path_key(&path);
            let exists = existing.contains(&key);
            *by_path.entry(key).or_insert_with(|| {
                let dir = Path::new(&path);
                let name = if title.trim().is_empty() {
                    dir.file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or(&path)
                        .to_owned()
                } else {
                    title
                };
                let index = rows.len();
                rows.push(Row {
                    name,
                    exists,
                    missing: !dir.is_dir(),
                    path,
                    sessions: vec![],
                });
                index
            })
        };
        for (path, name) in registry(&plan.source)? {
            add(&mut plan.rows, path, name);
        }
        let logs = logs::scan(&plan.source)?;
        // Ambiguous IDs must never attach another project's history to a selection.
        let mut seen = BTreeSet::new();
        let mut ambiguous = BTreeSet::new();
        for log in &logs {
            if !seen.insert(log.id.clone()) {
                ambiguous.insert(log.id.clone());
            }
        }
        let mut needed = BTreeSet::new();
        for log in logs {
            if !local(&log.cwd) || ambiguous.contains(&log.id) {
                continue;
            }
            if !logs::imported(target, &log) {
                if occupied.contains(&log.id) {
                    continue;
                }
                needed.insert(log.id.clone());
            }
            if log.parent.is_none() {
                add(&mut plan.rows, log.cwd.clone(), String::new());
            }
            plan.logs.insert(log.id.clone(), log);
        }
        // Retry a missing child even if its parent was already imported. Only
        // same-project branches reachable from a root can be selected.
        let mut pending: Vec<_> = needed.iter().cloned().collect();
        while let Some(id) = pending.pop() {
            let log = &plan.logs[&id];
            if let Some(parent) = &log.parent {
                if plan
                    .logs
                    .get(parent)
                    .is_some_and(|p| path_key(&p.cwd) == path_key(&log.cwd))
                {
                    plan.children.entry(parent.clone()).or_default().push(id);
                    if needed.insert(parent.clone()) {
                        pending.push(parent.clone());
                    }
                }
            } else {
                plan.rows[by_path[&path_key(&log.cwd)]].sessions.push(id);
            }
        }
        plan.rows.retain(|w| !w.exists || !w.sessions.is_empty());
        Ok(plan)
    }

    fn validate(&self, selected: &[usize]) -> Result<()> {
        let mut seen = BTreeSet::new();
        ensure!(!selected.is_empty(), "import/empty");
        for pick in selected {
            let row = self.rows.get(*pick).context("import/stale")?;
            ensure!(
                seen.insert(pick) && !row.missing && Path::new(&row.path).is_dir(),
                "import/stale"
            );
        }
        Ok(())
    }

    // A child is never a standalone selection. A failed parent stops only its own branch.
    fn copy_sessions(&self, target: &Path, ids: &[String]) -> (usize, usize) {
        let mut pending = ids.to_vec();
        let mut visited = BTreeSet::new();
        let (mut copied, mut failed) = (0, 0);
        while let Some(id) = pending.pop() {
            let Some(log) = self.logs.get(&id) else {
                continue;
            };
            if !visited.insert(id.clone()) {
                continue;
            }
            match logs::copy(&self.source, target, log) {
                Ok(added) => {
                    if log.parent.is_none() && added {
                        copied += 1;
                    }
                    if let Some(children) = self.children.get(&id) {
                        pending.extend_from_slice(children);
                    }
                }
                Err(_) => failed += 1,
            }
        }
        (copied, failed)
    }
}

impl DshNshService {
    pub async fn workspace_import(&self, op: &str, params: Value) -> Result<Value> {
        ensure!(
            self.active_gateway.lock().unwrap().is_none(),
            "import/local-only"
        );
        let mut slot = self.workspace_import.lock().await;
        let target = self.dsh_home.clone();
        if op == "preview" {
            *slot = None;
            let source = match params["source"].as_str() {
                Some(path) if local(path) => PathBuf::from(path),
                Some(_) => anyhow::bail!("import/not-found"),
                None => dirs::home_dir().context("import/not-found")?.join(".dsh"),
            };
            let (existing, occupied) = {
                let state = self.state.lock().unwrap();
                (
                    state
                        .workspaces
                        .iter()
                        .filter(|w| w.exec_host_id.is_none())
                        .map(|w| path_key(&w.path))
                        .collect(),
                    state.local_sessions.iter().map(|s| s.id.clone()).collect(),
                )
            };
            let plan = tokio::task::spawn_blocking(move || {
                Plan::scan(source, &target, existing, occupied)
            })
            .await??;
            let rows: Vec<_> = plan.rows.iter().map(|r|json!({"name":r.name,"path":r.path,"missing":r.missing,"sessionCount":r.sessions.len()})).collect();
            let reply = json!({"token":plan.token,"source":plan.source,"workspaces":rows});
            *slot = Some(plan);
            return Ok(reply);
        }
        ensure!(
            op == "apply" && params["confirmed"] == true,
            "import/confirmation-required"
        );
        let selected: Vec<usize> = serde_json::from_value(params["selected"].clone())?;
        let plan = slot.as_ref().context("import/stale")?;
        ensure!(params["token"] == plan.token, "import/stale");
        plan.validate(&selected)?;
        // The source is local. Never register its paths on a paired computer.
        let _guard = self.lifecycle.lock().await;
        let conn = self.host_connection().await?;
        let status = self.runtime.status();
        ensure!(
            self.active_gateway.lock().unwrap().is_none()
                && status.connected
                && status.dsh_pid.is_some()
                && status.dsh_url.as_deref().map(|s| s.trim_end_matches('/'))
                    == Some(&conn.base_url),
            "import/local-only"
        );
        let inventory = conn.list_sessions().await?;
        let live: BTreeSet<_> = inventory["items"]
            .as_array()
            .context("import/stale")?
            .iter()
            .filter_map(|s| s["sessionId"].as_str())
            .collect();
        ensure!(
            plan.logs
                .values()
                .all(|log| !live.contains(log.id.as_str()) || logs::imported(&target, log)),
            "import/stale"
        );
        let plan = std::sync::Arc::new(slot.take().unwrap());
        self.refresh_workspaces(&conn).await?;
        let (mut workspaces, mut sessions, mut failed) = (0, 0, 0);
        for pick in selected {
            let row = &plan.rows[pick];
            let exists = self
                .state
                .lock()
                .unwrap()
                .workspaces
                .iter()
                .any(|w| w.exec_host_id.is_none() && path_key(&w.path) == path_key(&row.path));
            if !exists
                && self
                    .workspace_command(
                        "workspaces/create",
                        json!({"path":row.path,"name":row.name}),
                    )
                    .await
                    .is_err()
            {
                failed += 1;
                continue;
            }
            workspaces += 1;
            if !row.sessions.is_empty() {
                let plan = plan.clone();
                let target = target.clone();
                let (n, errors) = tokio::task::spawn_blocking(move || {
                    plan.copy_sessions(&target, &plan.rows[pick].sessions)
                })
                .await?;
                sessions += n;
                failed += errors;
            }
        }
        self.sync_host_sessions(&conn).await?;
        Ok(json!({"workspaces":workspaces,"sessions":sessions,"failed":failed}))
    }
}

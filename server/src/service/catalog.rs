use super::skills::scan_local_skills;
use super::*;
use crate::types::HostCommandEntry;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::path::PathBuf;
use tokio::time::{Duration, timeout};

// models.dart::ModelCatalog.fromJson and features_api.dart::listAgentPresets/listSkills.
// Skills and commands belong to a session's agent composition & working directory, not just the host.
#[derive(Default)]
struct Catalog {
    models: Vec<ModelCatalogEntry>,
    host: Option<DshConnection>,
    snapshot: Option<PathBuf>,
    models_known: bool,
    presets: Vec<Value>,
    selection: Option<Value>,
    default_preset: Option<String>,
    errors: Vec<String>,
    pending: bool,
    presets_pending: bool,
    skills: Vec<SkillEntry>,
    skills_pending: bool,
    skills_error: Option<String>,
    commands: Vec<HostCommandEntry>,
    commands_pending: bool,
    commands_error: Option<String>,
    sid: Option<String>,
    preset: Option<String>,
    cwd: Option<String>,
    revision: u64,
    selected: bool,
}

type CatalogCell = Arc<Mutex<Catalog>>;

#[derive(Default)]
pub(super) struct Cache {
    current: Arc<Mutex<CatalogCell>>,
    writer: Arc<Mutex<()>>,
}

fn model_snapshot_path(root: &Path, device: &str, profile: &str, safe: bool) -> PathBuf {
    let owner = json!([device, profile, safe]);
    let key = Sha256::digest(owner.to_string().as_bytes());
    root.join("model-catalog").join(format!("{key:x}.json"))
}

fn rows(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

pub(super) fn parse_skills(value: &Value) -> Vec<SkillEntry> {
    let list = value
        .get("skills")
        .or_else(|| value.get("items"))
        .unwrap_or(value);
    rows(list)
        .filter_map(|s| {
            let name = s["name"].as_str().filter(|s| !s.is_empty())?.trim();
            if name.is_empty() {
                return None;
            }
            Some(SkillEntry {
                name: name.into(),
                description: s["description"].as_str().unwrap_or_default().into(),
                path: s["path"].as_str().map(String::from),
                when_to_use: s["whenToUse"]
                    .as_str()
                    .filter(|v| !v.trim().is_empty())
                    .map(String::from),
                model_invocable: s["modelInvocable"] != false,
            })
        })
        .collect()
}

fn parse_commands(value: &Value) -> Vec<HostCommandEntry> {
    let list = if value.is_array() {
        value
    } else {
        value.get("commands").or_else(|| value.get("items")).unwrap_or(value)
    };
    rows(list)
        .filter_map(|item| {
            let name = item["name"].as_str().filter(|s| !s.is_empty())?.trim();
            if name.is_empty() {
                return None;
            }
            Some(HostCommandEntry {
                name: name.into(),
                description: item["description"].as_str().unwrap_or_default().into(),
                definition_id: item["definitionId"]
                    .as_str()
                    .filter(|v| !v.trim().is_empty())
                    .map(String::from),
                input_hint: item["input"]["hint"]
                    .as_str()
                    .filter(|v| !v.trim().is_empty())
                    .map(String::from),
                accepts_attachments: item["input"]["attachments"] == true,
            })
        })
        .collect()
}

impl Catalog {
    fn retain_registered(&mut self, data: &Value, cached: Vec<ModelCatalogEntry>) {
        let Some(list) = data.as_array().or_else(|| data["providers"].as_array()) else {
            return;
        };
        let ids = list
            .iter()
            .filter_map(|item| item["id"].as_str())
            .collect::<BTreeSet<_>>();
        if !list.is_empty() && ids.is_empty() {
            return;
        }
        if !self.models_known {
            self.models = cached;
        }
        self.models
            .retain(|entry| ids.contains(entry.provider.as_str()));
        self.models_known = true;
        self.check_selection();
    }

    fn check_selection(&mut self) {
        self.selection = self.selection.take().filter(|selected| {
            self.models.iter().any(|model| {
                selected["provider"] == model.provider && selected["model"] == model.id
            })
        });
    }

    fn load_models(&mut self, data: &Value) {
        if !data["groups"].is_array() {
            self.errors.push("Invalid model catalog".into());
            return;
        }
        let previous = std::mem::take(&mut self.models);
        self.models_known = true;
        for group in rows(&data["groups"]) {
            let Some(provider) = group["id"].as_str() else {
                continue;
            };
            for model in rows(&group["models"]) {
                let Some(id) = model["id"].as_str() else {
                    continue;
                };
                let reasoning = &model["reasoning"];
                self.models.push(ModelCatalogEntry {
                    description: model["description"].as_str().map(str::to_owned),
                    billing_group: model
                        .get("billingGroup")
                        .filter(|v| v["group"].is_string())
                        .cloned(),
                    badge: model.get("badge").filter(|v| v.is_object()).cloned(),
                    provider: provider.into(),
                    id: id.into(),
                    label: model["name"].as_str().unwrap_or(id).into(),
                    supports_reasoning: reasoning.is_object(),
                    efforts: rows(&reasoning["efforts"])
                        .filter_map(|e| e["id"].as_str().map(String::from))
                        .collect(),
                    context_window: model["contextWindow"].as_u64().unwrap_or_default(),
                    max_output: model["maxOutput"].as_u64().unwrap_or_default(),
                    supports_vision: model["supportsVision"] == true,
                });
            }
        }
        // A provider in failures is still registered. Missing groups without a
        // failure are authoritative removals, even when every group is empty.
        let mut failed = BTreeSet::new();
        for failure in rows(&data["failures"]) {
            if let Some(id) = failure["id"].as_str() {
                failed.insert(id);
            }
            if let Some(message) = failure["message"].as_str() {
                self.errors.push(message.into());
            }
        }
        self.models.extend(
            previous
                .into_iter()
                .filter(|model| failed.contains(model.provider.as_str())),
        );
        self.selection = Some(data["default"].clone());
        self.check_selection();
    }

    fn load_presets(&mut self, data: &Value) {
        for row in rows(&data["presets"]) {
            let Some(id) = row["id"].as_str() else {
                continue;
            };
            if row["isDefault"] == true {
                self.default_preset = Some(id.into());
            }
            self.presets.push(json!({"id":id,"label":row["name"].as_str().unwrap_or(id),
                "description":row["description"].as_str().unwrap_or_default(),"broken":row["broken"]}));
        }
    }
}

async fn bounded(conn: &DshConnection, call: impl Future<Output = Result<Value>>) -> Result<Value> {
    let _slot = conn.background_read().await;
    Ok(timeout(Duration::from_secs(15), call).await??)
}

impl Cache {
    pub(super) fn clear(&self) {
        *self.current.lock().unwrap() = Default::default();
    }

    pub(super) fn invalidate_selection(&self) {
        let cell = self.current.lock().unwrap().clone();
        let mut c = cell.lock().unwrap();
        c.selected = false;
        c.revision += 1;
    }

    fn start(&self, conn: DshConnection, snapshot: Option<PathBuf>) {
        let mut owner = self.current.lock().unwrap();
        let mut next = Catalog {
            pending: true,
            presets_pending: true,
            host: Some(conn.clone()),
            snapshot,
            ..Default::default()
        };
        if next.snapshot.is_none() {
            let previous = owner.lock().unwrap();
            if previous
                .host
                .as_ref()
                .is_some_and(|host| !host.same_host(&conn))
            {
                return;
            }
            next.snapshot = previous.snapshot.clone();
            next.models_known = previous.models_known;
            next.models = previous.models.clone();
            next.selection = previous.selection.clone();
        }
        let path = next.snapshot.clone();
        let cold = !next.models_known;
        let cell = Arc::new(Mutex::new(next));
        *owner = cell.clone();
        drop(owner);

        let current = self.current.clone();
        let writer = self.writer.clone();
        let presets = cell.clone();
        let preset_host = conn.clone();
        tokio::spawn(async move {
            let result = bounded(
                &preset_host,
                preset_host.rpc_call("agentPresets/list", json!({})),
            )
            .await;
            let mut catalog = presets.lock().unwrap();
            match result {
                Ok(value) => catalog.load_presets(&value),
                Err(error) => catalog.errors.push(error.to_string()),
            }
            catalog.presets_pending = false;
        });
        tokio::spawn(async move {
            // DSH waits for every adapter. Verify saved route ownership in
            // parallel, outside the gateway's serialized background read slot.
            let restore = async {
                let cached = if cold {
                    let Some(file) = &path else { return };
                    let Ok(bytes) = tokio::fs::read(file).await else {
                        return;
                    };
                    let Ok(rows) = serde_json::from_slice(&bytes) else {
                        return;
                    };
                    rows
                } else {
                    Vec::new()
                };
                conn.wait_for_first_snapshot().await;
                let providers = conn.rpc_call("llm/listProviders", json!({}));
                if let Ok(Ok(list)) = timeout(Duration::from_secs(4), providers).await {
                    cell.lock().unwrap().retain_registered(&list, cached);
                }
            };
            let load = async {
                let _slot = conn.background_read().await;
                timeout(Duration::from_secs(60), conn.models_catalog()).await?
            };
            tokio::pin!(load, restore);
            let result = tokio::select! {
                () = &mut restore => load.await,
                result = &mut load => {
                    // Complete, authoritative results never wait for the optional check.
                    if !result.as_ref().is_ok_and(|v| {
                        v["groups"].is_array() && rows(&v["failures"]).next().is_none()
                    }) {
                        restore.await;
                    }
                    result
                }
            };
            let models = {
                let mut catalog = cell.lock().unwrap();
                catalog.pending = false;
                match result {
                    Ok(value) => {
                        catalog.load_models(&value);
                        if !value["groups"].is_array() {
                            return;
                        }
                        catalog.models.clone()
                    }
                    Err(error) => {
                        catalog.errors.push(error.to_string());
                        return;
                    }
                }
            };
            let Some(path) = path.clone() else { return };
            let cell = cell.clone();
            tokio::task::spawn_blocking(move || {
                // Serialize only the filesystem commits, never picker reads.
                let _write = writer.lock().unwrap();
                if !Arc::ptr_eq(&current.lock().unwrap(), &cell) {
                    return;
                }
                let Ok(bytes) = serde_json::to_vec(&models) else {
                    return;
                };
                if std::fs::read(&path).ok().as_ref() != Some(&bytes) {
                    let _ = crate::store::write_atomic(&path, &bytes, true);
                }
            });
        });
    }

    pub(super) fn refresh(&self, conn: DshConnection) {
        self.start(conn, None);
    }

    fn select(
        &self,
        conn: DshConnection,
        sid: Option<String>,
        preset: Option<String>,
        cwd: Option<String>,
        local: Option<(PathBuf,Option<PathBuf>)>,
        fallback_sid: Option<String>,
    ) {
        let cell = self.current.lock().unwrap().clone();
        let target_sid = sid.clone().or(fallback_sid);
        let revision = {
            let mut c = cell.lock().unwrap();
            if c.selected && c.sid == sid && c.preset == preset && c.cwd == cwd {
                return;
            }
            c.selected = true;
            c.sid = sid.clone();
            c.preset = preset.clone();
            c.cwd = cwd.clone();
            c.revision += 1;
            c.skills.clear();
            c.commands.clear();
            c.skills_pending = target_sid.is_some() || local.is_some();
            c.commands_pending = target_sid.is_some();
            c.skills_error = None;
            c.commands_error = None;
            c.revision
        };
        let is_draft = sid.is_none();
        tokio::spawn(async move {
            if is_draft && conn.gateway.is_some() {
                conn.wait_for_first_snapshot().await;
                // The first selected session takes precedence over draft data.
                if cell.lock().unwrap().revision != revision {
                    return;
                }
            }
            let (skills_res, commands_res) = if let Some(id) = target_sid {
                let (s, cmd) = tokio::join!(
                    bounded(&conn, conn.skills_list(&id)),
                    bounded(&conn, conn.commands_list(&id))
                );
                (Some(s), Some(cmd))
            } else {
                (None, None)
            };

            let mut skills = skills_res.as_ref()
                .and_then(|result| result.as_ref().ok())
                .map(parse_skills)
                .unwrap_or_default();
            if let Some((home,bundled)) = local {
                skills = tokio::task::spawn_blocking(move || {
                    if is_draft && skills.is_empty() {
                        return scan_local_skills(cwd.as_deref(), &home,bundled);
                    }
                    super::skills::filter_disabled(&mut skills, cwd.as_deref(), &home);
                    skills
                }).await.unwrap_or_default();
            }

            let mut c = cell.lock().unwrap();
            if c.revision != revision {
                return;
            }
            c.skills_pending = false;
            c.commands_pending = false;

            if let Some(Err(error)) = skills_res && skills.is_empty() {
                c.skills_error = Some(error.to_string());
            }
            c.skills = skills;

            if let Some(result) = commands_res {
                match result {
                    Ok(v) => c.commands = parse_commands(&v),
                    Err(e) => {
                        if !is_draft {
                            c.commands_error = Some(e.to_string());
                        }
                    }
                }
            }
        });
    }

    pub(super) fn snapshot(&self) -> Value {
        let cell = self.current.lock().unwrap().clone();
        let c = cell.lock().unwrap();
        json!({
            "models": c.models,
            "modelsKnown": c.models_known,
            "presets": c.presets,
            "selection": c.selection,
            "defaultPreset": c.default_preset,
            "skills": c.skills,
            "commands": c.commands,
            "pending": c.pending || c.presets_pending || c.skills_pending || c.commands_pending,
            "errors": c.errors.iter().chain(c.skills_error.iter()).chain(c.commands_error.iter()).collect::<Vec<_>>(),
        })
    }
}

impl DshNshService {
    pub(super) fn attach_catalog(&self, conn: DshConnection, device: &str) {
        let status = self.runtime.status();
        let path =
            model_snapshot_path(self.store.root(), device, &status.profile, status.safe_mode);
        self.catalog.start(conn, Some(path));
    }

    pub(super) async fn read_catalog(&self, params: Value) -> Result<Value> {
        let _guard = self.lifecycle.lock().await;
        let conn = self.host_connection().await?;
        if params["refresh"] == true {
            self.catalog.refresh(conn.clone());
        }
        let sid = params["sessionId"].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
        let (preset, cwd, fallback_sid) = {
            let st = self.state.lock().unwrap();
            let param_preset = params["preset"].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
            let param_cwd = params["cwd"].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
            if let Some(id) = sid.as_deref() {
                let s = st.local_sessions.iter().find(|s| s.id == id);
                (
                    s.map(|s| s.preset.clone()).filter(|p| !p.is_empty()).or(param_preset),
                    s.and_then(|s| s.cwd.clone()).filter(|d| !d.is_empty()).or(param_cwd),
                    None,
                )
            } else {
                let fb = st
                    .local_sessions
                    .iter()
                    .find(|s| s.backend == "dsh")
                    .map(|s| s.id.clone());
                let default_cwd = param_cwd.or_else(|| st.workspaces.first().map(|w| w.path.clone()));
                (param_preset, default_cwd, fb)
            }
        };
        let local = self.active_gateway.lock().unwrap().is_none()
            .then(|| (self.dsh_home.clone(),self.runtime.bundled_skill_dir()));
        let cwd = if sid.is_none() && local.is_some() {
            self.skill_workspace(None, cwd.as_deref())
        } else {
            cwd
        };
        self.catalog.select(conn, sid, preset, cwd, local, fallback_sid);
        Ok(self.catalog.snapshot())
    }
}

#[test]
fn cached_models_are_scoped_to_live_routes_and_only_failed_groups_survive_refresh() {
    let root = Path::new("fixture");
    let local = model_snapshot_path(root, "local", "main", false);
    assert_ne!(local, model_snapshot_path(root, "remote", "main", false));
    assert_ne!(local, model_snapshot_path(root, "local", "work", false));
    assert_ne!(local, model_snapshot_path(root, "local", "main", true));
    let mut old = Catalog::default();
    old.load_models(&json!({"groups":[
        {"id":"a","models":[{"id":"current"}]},
        {"id":"b","models":[{"id":"other"}]},
        {"id":"removed","models":[{"id":"gone"}]}
    ]}));
    let mut cold = Catalog::default();
    cold.retain_registered(&json!([{"id":"a"},{"id":"b"}]), old.models);
    assert_eq!(cold.models.len(), 2);
    cold.load_models(&json!({"groups":[{"id":"b","models":[{"id":"updated"}]}],
        "failures":[{"id":"a","message":"timed out"}]}));
    assert_eq!(cold.models[0].id, "updated");
    assert_eq!(cold.models[1].id, "current");
    cold.retain_registered(&json!([{"id":"b"}]), Vec::new());
    assert_eq!(cold.models.len(), 1);
    cold.load_models(&json!({"groups":[],"failures":[]}));
    assert!(cold.models_known && cold.models.is_empty());
}

#[test]
fn catalog_follows_host_order_and_provider_identity() {
    let mut c = Catalog::default();
    c.load_models(&json!({"groups":[{"id":"a","models":[{"id":"x"}]},{"id":"b","models":[{"id":"x","reasoning":{"efforts":[{"id":"high"}]}}]}],"default":{"provider":"b","model":"x"}}));
    assert_eq!(c.models.len(), 2);
    assert_eq!(c.models[0].provider, "a");
    assert_eq!(c.models[1].efforts, ["high"]);
    assert_eq!(c.selection.as_ref().unwrap()["provider"], "b");
    c.load_presets(&json!({"presets":[{"id":"p","isDefault":true}]}));
    assert_eq!(c.default_preset.as_deref(), Some("p"));
}

#[test]
fn parse_commands_and_skills_handles_host_shapes() {
    let cmds = parse_commands(&json!([
        {"name": "compact", "description": "Compact context", "definitionId": "dsh:compact"},
        {"name": "review", "description": "Review diff", "input": {"hint": "[scope]", "attachments": true}}
    ]));
    assert_eq!(cmds.len(), 2);
    assert_eq!(cmds[0].definition_id.as_deref(), Some("dsh:compact"));
    assert_eq!(cmds[1].input_hint.as_deref(), Some("[scope]"));
    assert!(cmds[1].accepts_attachments);

    let skills = parse_skills(&json!({"skills": [
        {"name": "architect", "description": "Design first", "modelInvocable": false, "whenToUse": "non-trivial"}
    ]}));
    assert_eq!(skills.len(), 1);
    assert!(!skills[0].model_invocable);
    assert_eq!(skills[0].when_to_use.as_deref(), Some("non-trivial"));
}

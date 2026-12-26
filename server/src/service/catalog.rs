use super::*;
use crate::types::HostCommandEntry;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use tokio::time::{Duration, timeout};

// models.dart::ModelCatalog.fromJson and features_api.dart::listAgentPresets/listSkills.
// Skills and commands belong to a session's agent composition & working directory, not just the host.
#[derive(Default)]
struct Catalog {
    models: Vec<ModelCatalogEntry>,
    presets: Vec<Value>,
    selection: Option<Value>,
    default_preset: Option<String>,
    errors: Vec<String>,
    pending: bool,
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
}

#[derive(Default)]
pub(super) struct Cache(Mutex<Arc<Mutex<Catalog>>>);

fn rows(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn parse_skills(value: &Value) -> Vec<SkillEntry> {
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

fn unquote_yaml(raw: &str) -> String {
    let s = raw.trim();
    if s.len() >= 2 && ((s.starts_with('"') && s.ends_with('"')) || (s.starts_with('\'') && s.ends_with('\''))) {
        s[1..s.len() - 1].replace("\\\"", "\"").replace("\\'", "'")
    } else {
        s.to_owned()
    }
}

fn parse_skill_frontmatter(path: &Path, fallback_name: &str) -> Option<SkillEntry> {
    let content = std::fs::read_to_string(path).ok()?;
    let rest = content
        .strip_prefix("---\r\n")
        .or_else(|| content.strip_prefix("---\n"))?;
    let end = rest.find("\n---").or_else(|| rest.find("\r\n---"))?;
    let header = &rest[..end];
    let mut name: Option<String> = None;
    let mut description = String::new();
    let mut when_to_use: Option<String> = None;
    let mut disable_model = false;
    let mut disable_user = false;
    for line in header.lines() {
        let Some((k, v)) = line.split_once(':') else {
            continue;
        };
        let key = k.trim();
        let val = unquote_yaml(v);
        match key {
            "name" if !val.is_empty() => name = Some(val),
            "description" => description = val,
            "when-to-use" | "whenToUse" if !val.is_empty() => when_to_use = Some(val),
            "disable-model-invocation" => disable_model = val.eq_ignore_ascii_case("true"),
            "user-invocable" => disable_user = val.eq_ignore_ascii_case("false"),
            _ => {}
        }
    }
    if disable_user {
        return None;
    }
    Some(SkillEntry {
        name: name.unwrap_or_else(|| fallback_name.to_owned()),
        description,
        path: Some(path.to_string_lossy().into_owned()),
        when_to_use,
        model_invocable: !disable_model,
    })
}

fn scan_local_skills(cwd: Option<&str>, dsh_home: &Path) -> Vec<SkillEntry> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(dir) = cwd.map(str::trim).filter(|s| !s.is_empty()) {
        let base = Path::new(dir);
        roots.push(base.join(".dsh").join("skills"));
        roots.push(base.join(".agents").join("skills"));
    }
    roots.push(dsh_home.join("skills"));

    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for root in roots {
        let Ok(entries) = std::fs::read_dir(&root) else {
            continue;
        };
        let mut dirs: Vec<_> = entries.flatten().collect();
        dirs.sort_by_key(|e| e.file_name());
        for entry in dirs {
            let skill_dir = entry.path();
            if !skill_dir.is_dir() {
                continue;
            }
            let md = skill_dir.join("SKILL.md");
            if !md.is_file() {
                continue;
            }
            let fallback = entry.file_name().to_string_lossy().into_owned();
            if let Some(skill) = parse_skill_frontmatter(&md, &fallback) {
                let key = skill.name.to_ascii_lowercase();
                if seen.insert(key) {
                    out.push(skill);
                }
            }
        }
    }
    out
}

impl Catalog {
    fn load_models(&mut self, data: &Value) {
        for group in rows(&data["groups"]) {
            let Some(provider) = group["id"].as_str() else {
                continue;
            };
            for model in rows(&group["models"]) {
                let Some(id) = model["id"].as_str() else {
                    continue;
                };
                if [id, provider]
                    .iter()
                    .any(|s| s.to_ascii_lowercase().contains("gemini"))
                {
                    continue;
                }
                let reasoning = &model["reasoning"];
                self.models.push(ModelCatalogEntry {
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
        let default = &data["default"];
        if self
            .models
            .iter()
            .any(|m| default["provider"] == m.provider && default["model"] == m.id)
        {
            self.selection = Some(default.clone());
        }
        for failure in rows(&data["failures"]) {
            if let Some(message) = failure["message"].as_str() {
                self.errors.push(message.into());
            }
        }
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

async fn bounded(call: impl Future<Output = Result<Value>>) -> Result<Value> {
    Ok(timeout(Duration::from_secs(15), call).await??)
}

impl Cache {
    pub(super) fn clear(&self) {
        *self.0.lock().unwrap() = Default::default();
    }

    pub(super) fn invalidate_selection(&self) {
        let cell = self.0.lock().unwrap().clone();
        let mut c = cell.lock().unwrap();
        c.sid = None;
        c.preset = None;
        c.cwd = None;
    }

    pub(super) fn refresh(&self, conn: DshConnection) {
        // Replacing the cell retires in-flight requests from a previous host.
        let cell = Arc::new(Mutex::new(Catalog {
            pending: true,
            ..Default::default()
        }));
        *self.0.lock().unwrap() = cell.clone();
        tokio::spawn(async move {
            let (models, presets) = tokio::join!(
                bounded(conn.models_catalog()),
                bounded(conn.rpc_call("agentPresets/list", json!({})))
            );
            let mut c = cell.lock().unwrap();
            match models {
                Ok(v) => c.load_models(&v),
                Err(e) => c.errors.push(e.to_string()),
            }
            match presets {
                Ok(v) => c.load_presets(&v),
                Err(e) => c.errors.push(e.to_string()),
            }
            c.pending = false;
        });
    }

    fn select(
        &self,
        conn: DshConnection,
        sid: Option<String>,
        preset: Option<String>,
        cwd: Option<String>,
        dsh_home: PathBuf,
        fallback_sid: Option<String>,
    ) {
        let cell = self.0.lock().unwrap().clone();
        let target_sid = sid.clone().or(fallback_sid);
        let revision = {
            let mut c = cell.lock().unwrap();
            if c.sid == sid && c.preset == preset && c.cwd == cwd {
                return;
            }
            c.sid = sid.clone();
            c.preset = preset.clone();
            c.cwd = cwd.clone();
            c.revision += 1;
            c.skills.clear();
            c.commands.clear();
            c.skills_pending = target_sid.is_some();
            c.commands_pending = target_sid.is_some();
            c.skills_error = None;
            c.commands_error = None;
            c.revision
        };
        let is_draft = sid.is_none();
        tokio::spawn(async move {
            let (skills_res, commands_res) = if let Some(id) = target_sid {
                let (s, cmd) = tokio::join!(
                    bounded(conn.skills_list(&id)),
                    bounded(conn.commands_list(&id))
                );
                (Some(s), Some(cmd))
            } else {
                (None, None)
            };

            let fallback_skills = if is_draft {
                match &skills_res {
                    Some(Ok(v)) if !parse_skills(v).is_empty() => None,
                    _ => Some(scan_local_skills(cwd.as_deref(), &dsh_home)),
                }
            } else {
                None
            };

            let mut c = cell.lock().unwrap();
            if c.revision != revision {
                return;
            }
            c.skills_pending = false;
            c.commands_pending = false;

            if let Some(result) = skills_res {
                match result {
                    Ok(v) => {
                        let parsed = parse_skills(&v);
                        if !parsed.is_empty() {
                            c.skills = parsed;
                        } else if let Some(local) = fallback_skills {
                            c.skills = local;
                        }
                    }
                    Err(e) => {
                        if let Some(local) = fallback_skills {
                            c.skills = local;
                        } else {
                            c.skills_error = Some(e.to_string());
                        }
                    }
                }
            } else if let Some(local) = fallback_skills {
                c.skills = local;
            }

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
        let cell = self.0.lock().unwrap().clone();
        let c = cell.lock().unwrap();
        json!({
            "models": c.models,
            "presets": c.presets,
            "selection": c.selection,
            "defaultPreset": c.default_preset,
            "skills": c.skills,
            "commands": c.commands,
            "pending": c.pending || c.skills_pending || c.commands_pending,
            "errors": c.errors.iter().chain(c.skills_error.iter()).chain(c.commands_error.iter()).collect::<Vec<_>>(),
        })
    }
}

impl DshNshService {
    pub(super) async fn read_catalog(&self, params: Value) -> Result<Value> {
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
        self.catalog
            .select(conn, sid, preset, cwd, self.dsh_home.clone(), fallback_sid);
        Ok(self.catalog.snapshot())
    }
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

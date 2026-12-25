use super::*;
use tokio::time::{Duration, timeout};

// models.dart::ModelCatalog.fromJson and features_api.dart::listAgentPresets/listSkills.
// Skills belong to a single session's working directory, not the host.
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
    sid: Option<String>,
    revision: u64,
}

#[derive(Default)]
pub(super) struct Cache(Mutex<Arc<Mutex<Catalog>>>);

fn rows(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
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

    fn select(&self, conn: DshConnection, sid: Option<String>) {
        let cell = self.0.lock().unwrap().clone();
        let revision = {
            let mut c = cell.lock().unwrap();
            if c.sid == sid {
                return;
            }
            c.sid = sid.clone();
            c.revision += 1;
            c.skills.clear();
            c.skills_pending = sid.is_some();
            c.skills_error = None;
            c.revision
        };
        let Some(id) = sid else { return };
        tokio::spawn(async move {
            let result = bounded(conn.skills_list(&id)).await;
            let mut c = cell.lock().unwrap();
            if c.revision != revision {
                return;
            }
            c.skills_pending = false;
            match result {
                Ok(v) => {
                    c.skills = rows(&v["skills"])
                        .filter_map(|s| {
                            Some(SkillEntry {
                                name: s["name"].as_str().filter(|s| !s.is_empty())?.into(),
                                description: s["description"].as_str().unwrap_or_default().into(),
                                path: s["path"].as_str().map(String::from),
                                model_invocable: s["modelInvocable"] != false,
                            })
                        })
                        .collect()
                }
                Err(e) => c.skills_error = Some(e.to_string()),
            }
        });
    }

    pub(super) fn snapshot(&self) -> Value {
        let cell = self.0.lock().unwrap().clone();
        let c = cell.lock().unwrap();
        json!({"models":c.models,"presets":c.presets,"selection":c.selection,"defaultPreset":c.default_preset,
            "skills":c.skills,"pending":c.pending||c.skills_pending,"errors":c.errors.iter().chain(c.skills_error.iter()).collect::<Vec<_>>()})
    }
}

impl DshNshService {
    pub(super) async fn read_catalog(&self, params: Value) -> Result<Value> {
        let conn = self.host_connection().await?;
        if params["refresh"] == true {
            self.catalog.refresh(conn.clone());
        }
        self.catalog
            .select(conn, params["sessionId"].as_str().map(str::to_owned));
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

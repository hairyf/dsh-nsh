//! NSH edits explicit pi-ai routes, never the deployment layer or native account adapters.
use super::{DshConnection, DshNshService, require_str};
use anyhow::{Result, anyhow, bail, ensure};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    time::{Duration, Instant},
};
use tokio::time::timeout;
mod oauth;
mod probe;
const NS: &str = "llm-pi-ai";
// Serialize the Host revision check and the companion file update.
static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

async fn rpc(conn: &DshConnection, method: &str, args: Value) -> Result<Value> {
    timeout(Duration::from_secs(30), conn.rpc_call(method, args))
        .await
        .map_err(|_| anyhow!("{method}: 请求超时，请刷新后重试"))?
        .map_err(|e| {
            if e.to_string().contains("settings/conflict") {
                anyhow!("配置已变化，请刷新后重试")
            } else {
                anyhow!("{method}: DSH 请求失败，请检查配置")
            }
        })
}

fn route_id(id: &str) -> bool {
    id.starts_with(|c: char| c.is_ascii_lowercase())
        && id.split('-').all(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
        && !matches!(
            id,
            "constructor"
                | "prototype"
                | "deepseek-official"
                | "deepseek-account"
                | "deepseek-api-key"
        )
}
fn same_endpoint(old: &Value, d: &Value) -> bool {
    old["baseURL"] == d["baseURL"] && old["api"] == d["protocol"]
}
fn endpoint(old: &Value, d: &Value) -> Result<Value> {
    let api = require_str(d, "protocol")?;
    ensure!(
        matches!(
            api.as_str(),
            "openai-completions"
                | "openai-responses"
                | "anthropic-messages"
                | "google-generative-ai"
        ),
        "不支持此协议"
    );
    let base = require_str(d, "baseURL")?;
    let url = url::Url::parse(&base).map_err(|_| anyhow!("服务地址无效"))?;
    ensure!(
        matches!(url.scheme(), "http" | "https")
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && !base.contains(['\r', '\n', '\t', '\\']),
        "服务地址无效"
    );
    let mut p = json!({"api":api,"baseURL":base});
    let mut headers = Map::new();
    let mut seen = BTreeSet::new();
    if let Some(h) = d.get("headers") {
        let h = h.as_object().ok_or_else(|| anyhow!("请求头无效"))?;
        ensure!(h.len() <= 64, "请求头过多");
        for (name, v) in h {
            let lower = name.to_ascii_lowercase();
            ensure!(
                !matches!(
                    lower.as_str(),
                    "host"
                        | "content-length"
                        | "transfer-encoding"
                        | "connection"
                        | "upgrade"
                        | "proxy-authorization"
                ) && seen.insert(lower)
                    && reqwest::header::HeaderName::from_bytes(name.as_bytes()).is_ok(),
                "请求头名称无效"
            );
            let mut value = v.as_str().ok_or_else(|| anyhow!("请求头无效"))?;
            if value.is_empty() {
                ensure!(same_endpoint(old, d), "修改接口后请重新输入请求头");
                value = old["headers"][name]
                    .as_str()
                    .ok_or_else(|| anyhow!("请重新输入请求头"))?;
            }
            ensure!(
                reqwest::header::HeaderValue::from_str(value).is_ok(),
                "请求头值无效"
            );
            headers.insert(name.clone(), json!(value));
        }
    } else if old["headers"].is_object() {
        ensure!(same_endpoint(old, d), "修改接口后请重新输入请求头");
        p["headers"] = old["headers"].clone();
    }
    if !headers.is_empty() {
        p["headers"] = Value::Object(headers);
    }
    Ok(p)
}

// DSH treats an empty model list as the entire installed catalog. Keep inactive
// rows outside the namespace, including a whole route if no model is active.
fn routes(view: &Value, parked: &Value) -> Map<String, Value> {
    let mut routes = Map::new();
    if let Some(user) = view["user"]["providers"].as_object() {
        for (id, p) in user {
            if !p.is_object() || !view["base"]["providers"][id].is_null() {
                continue;
            }
            let mut p = p.clone();
            p["enabled"] = json!(true);
            if let Some(models) = p["models"].as_array_mut() {
                for m in models.iter_mut().filter(|m| m.is_object()) {
                    m["enabled"] = json!(true);
                }
                if let Some(disabled) = parked[id]["disabled"].as_array() {
                    for row in disabled {
                        if !models.iter().any(|m| m["id"] == row["model"]["id"]) {
                            models.insert(
                                (row["index"].as_u64().unwrap_or_default() as usize)
                                    .min(models.len()),
                                row["model"].clone(),
                            );
                        }
                    }
                }
            }
            routes.insert(id.clone(), p);
        }
    }
    if let Some(data) = parked.as_object() {
        for (id, item) in data {
            if item["profile"].is_object() && view["base"]["providers"][id].is_null() {
                routes
                    .entry(id.clone())
                    .or_insert_with(|| item["profile"].clone());
            }
        }
    }
    routes
}

// Presentation metadata lives beside inactive rows, never in a Host profile.
fn copy_metadata(from: &Value, to: &mut Value) {
    for field in ["description", "logo"] {
        if let Some(value) = from[field].as_str().filter(|v| !v.trim().is_empty()) {
            to[field] = json!(value);
        }
    }
}

// The pi-ai route accepts text/image chat models only. Keep other selections in
// the companion, including older audio-only presets saved without a type.
fn chat_model(model: &Value) -> bool {
    if model["type"].as_str().is_some_and(|kind| kind != "chat") {
        return false;
    }
    model["input"].as_array().is_none_or(|inputs| {
        inputs.is_empty() || inputs.iter().any(|item| item == "text" || item == "image")
    })
}

fn split(mut p: Value) -> (Value, Value) {
    let mut active = vec![];
    let mut disabled = vec![];
    for (i, m) in p["models"].as_array().unwrap().iter().enumerate() {
        if m["enabled"] == false || !chat_model(m) {
            disabled.push(json!({"index":i,"model":m}));
        } else {
            let mut m = m.clone();
            m.as_object_mut().unwrap().remove("enabled");
            m.as_object_mut().unwrap().remove("type");
            if let Some(inputs) = m.get_mut("input").and_then(Value::as_array_mut) {
                inputs.retain(|item| item == "text" || item == "image");
            }
            active.push(m);
        }
    }
    if p["enabled"] == false || active.is_empty() {
        return (Value::Null, json!({"profile":p}));
    }
    p.as_object_mut().unwrap().remove("enabled");
    p["models"] = Value::Array(active);
    (
        p,
        if disabled.is_empty() {
            Value::Null
        } else {
            json!({"disabled":disabled})
        },
    )
}
const MODEL_FIELDS: [&str; 6] = [
    "id",
    "name",
    "contextWindow",
    "maxTokens",
    "input",
    "reasoningEfforts",
];
fn profile(old: &Value, d: &Value, key: Option<&str>, id: &str) -> Result<Value> {
    let mut p = if old.is_object() {
        old.clone()
    } else {
        json!({})
    };
    let obj = p.as_object_mut().unwrap();
    obj.remove("headers");
    obj.extend(endpoint(old, d)?.as_object().unwrap().clone());
    if let Some(name) = d["displayName"].as_str().filter(|s| !s.trim().is_empty()) {
        p["displayName"] = json!(name);
    } else {
        obj.remove("displayName");
    }
    if let Some(key) = key {
        if key.is_empty() {
            p.as_object_mut().unwrap().remove("apiKeyEnv");
        } else {
            ensure!(
                !key.trim().is_empty() && !key.contains(['\r', '\n']),
                "API Key 无效"
            );
            p["apiKeyEnv"] = json!(key_ref(id, &d["protocol"], &d["baseURL"]));
        }
    } else if old["apiKeyEnv"].is_string() {
        ensure!(same_endpoint(old, d), "修改接口后请重新输入或清除 API Key");
    }
    p["enabled"] = json!(
        d["enabled"]
            .as_bool()
            .ok_or_else(|| anyhow!("缺少启用状态"))?
    );
    let mut models = vec![];
    let mut ids = BTreeSet::new();
    for row in d["models"]
        .as_array()
        .ok_or_else(|| anyhow!("缺少模型列表"))?
    {
        let mid = require_str(row, "id")?;
        ensure!(
            mid.trim() == mid && ids.insert(mid.clone()),
            "模型 ID 无效或重复"
        );
        let mut m = old["models"]
            .as_array()
            .and_then(|ms| ms.iter().find(|m| m["id"] == mid))
            .cloned()
            .unwrap_or_else(|| json!({}));
        for field in MODEL_FIELDS {
            m.as_object_mut().unwrap().remove(field);
            if !row[field].is_null() {
                m[field] = row[field].clone();
            }
        }
        if m["input"].is_null() && row["inputModalities"].is_array() {
            m["input"] = row["inputModalities"].clone();
        }
        if let Some(kind) = row["type"].as_str().filter(|kind| *kind != "chat") {
            m["type"] = json!(kind);
        }
        for k in ["maxTokens", "contextWindow"] {
            ensure!(
                m[k].is_null() || m[k].as_u64().is_some_and(|v| v > 0),
                "模型容量必须为正整数"
            );
        }
        m["enabled"] = json!(row["enabled"] != false);
        models.push(m);
    }
    p["models"] = Value::Array(models);
    Ok(p)
}
// Never point a changed endpoint at the previous endpoint's secret, even
// transiently between settings/mutate and credentials/set.
fn key_ref(id: &str, api: &Value, base: &Value) -> String {
    let hash = Sha256::digest(json!([id, api, base]).to_string());
    format!("DSH_NSH_{:.32}_API_KEY", format!("{hash:X}"))
}
fn revision(view: &Value, parked: &Value) -> Result<u64> {
    let rev = view["revision"]
        .as_u64()
        .ok_or_else(|| anyhow!("缺少 DSH 版本号"))?;
    // Include edits to disabled rows even when the Host mutation is a no-op.
    let hash = Sha256::digest(serde_json::to_vec(&(rev, parked))?);
    Ok(u64::from_be_bytes(hash[..8].try_into().unwrap()) >> 11)
}
async fn snapshot(conn: &DshConnection, view: &Value, parked: &Value) -> Result<Value> {
    let routes = routes(view, parked);
    let mut info = json!({});
    let refs: Vec<_> = routes
        .values()
        .filter_map(|p| p["apiKeyEnv"].as_str())
        .collect();
    for chunk in refs.chunks(64) {
        if let Ok(Value::Object(values)) =
            rpc(conn, "credentials/describe", json!({"refs":chunk})).await
        {
            info.as_object_mut().unwrap().extend(values);
        }
    }
    let mut providers = vec![];
    for (id, p) in routes {
        if oauth::reserved(&id) && p["baseURL"].is_null() {
            continue;
        }
        let mut out = json!({"id":id,"enabled":p["enabled"],"protocol":p["api"].as_str().unwrap_or_default(),"baseURL":p["baseURL"].as_str().unwrap_or_default()});
        if let Some(r) = p["apiKeyEnv"].as_str() {
            out["apiKeyEnv"] = json!(r);
            if let Some(configured) = info[r]["configured"].as_bool() {
                out["hasApiKey"] = json!(configured);
            }
        } else {
            out["hasApiKey"] = json!(false);
        }
        copy_metadata(&parked[&id], &mut out);
        let remote: BTreeSet<_> = parked[&id]["remoteModelIds"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        if p["displayName"].is_string() {
            out["displayName"] = p["displayName"].clone();
        }
        if let Some(h) = p["headers"].as_object() {
            out["headers"] = Value::Object(h.keys().map(|k| (k.clone(), json!(""))).collect());
        }
        out["models"] = Value::Array(
            p["models"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|m| {
                    let mut row = json!({"enabled":m["enabled"]!=false});
                    if m["id"].as_str().is_some_and(|id| remote.contains(id)) {
                        row["source"] = json!("remote");
                    }
                    if let Some(kind) = m["type"].as_str() {
                        row["type"] = json!(kind);
                    } else if m["input"] == json!(["audio"]) {
                        row["type"] = json!("asr");
                    }
                    for k in MODEL_FIELDS {
                        if !m[k].is_null() {
                            row[k] = m[k].clone();
                        }
                    }
                    row
                })
                .collect(),
        );
        providers.push(out);
    }
    Ok(json!({"revision":revision(view,parked)?,"providers":providers}))
}

impl DshNshService {
    pub(super) async fn providers(&self, action: &str, params: Value) -> Result<Value> {
        let conn = self.host_connection().await?;
        let oauth_save = action == "providers/oauthSave";
        if action.starts_with("providers/oauth")
            && !matches!(
                action,
                "providers/oauthList" | "providers/oauthSave" | "providers/oauthStart"
            )
        {
            let result = oauth::command(&conn, action, &params).await?;
            if result["status"] == "success" || action == "providers/oauthLogout" {
                self.catalog.refresh(conn.clone());
            }
            if action != "providers/oauthLogout" {
                return Ok(result);
            }
        }
        let guard = LOCK.lock().await;
        let settings = rpc(&conn, "settings/describe", json!({})).await?;
        let view = settings["namespaces"]
            .as_array()
            .and_then(|ns| ns.iter().find(|n| n["ns"] == NS))
            .ok_or_else(|| anyhow!("DSH 未提供 llm-pi-ai 配置"))?;
        let path = self.store.root().join(format!(
            "disabled-providers-{:x}.json",
            Sha256::digest(self.runtime.profile().as_bytes())
        ));
        let mut parked: Value = match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => json!({}),
            Err(e) => return Err(e.into()),
        };
        ensure!(parked.is_object(), "停用配置损坏");
        if action == "providers/list" {
            return snapshot(&conn, view, &parked).await;
        }
        if matches!(action, "providers/oauthList" | "providers/oauthLogout") {
            return oauth::list(&conn, view, &parked).await;
        }
        let d = &params["provider"];
        let delete = action == "providers/delete";
        let id = if oauth_save || action == "providers/oauthStart" {
            oauth::route(&params)?.to_owned()
        } else {
            require_str(if delete { &params } else { d }, "id")?
        };
        let rows = routes(view, &parked);
        let old = rows.get(&id).unwrap_or(&Value::Null);
        if action == "providers/oauthStart" {
            ensure!(!oauth::conflict(view, &id, old), "此路由已有自定义配置");
            return oauth::command(&conn, action, &params).await;
        }
        ensure!(
            oauth_save || !oauth::reserved(&id) || (old["baseURL"].is_string() && delete),
            "请使用专用 OAuth 路由"
        );
        let key = params
            .get("apiKey")
            .map(|v| v.as_str().ok_or_else(|| anyhow!("API Key 无效")))
            .transpose()?;
        if action == "providers/test" || action == "providers/discover" {
            let p = endpoint(old, d)?;
            let supplied = key.filter(|s| !s.is_empty());
            if action == "providers/test" {
                drop(guard);
                let model = require_str(&params, "model")?;
                let start = Instant::now();
                let result = if key.is_none() && old["apiKeyEnv"].is_string() {
                    Err(anyhow!("请重新输入 API Key 进行测试"))
                } else {
                    probe::test(&p, &model, supplied).await
                };
                return Ok(
                    json!({"ok":result.is_ok(),"message":result.err().map(|e|e.to_string()).unwrap_or_else(||"模型连接成功".into()),"latencyMs":start.elapsed().as_millis()}),
                );
            }
            let mut request = json!({"api":p["api"],"baseURL":p["baseURL"]});
            let active = &view["user"]["providers"][&id];
            let stored = active.is_object() && same_endpoint(active, d) && key != Some("");
            ensure!(
                if stored {
                    active["headers"] == p["headers"]
                } else {
                    p["headers"].is_null()
                },
                "请先保存请求头并启用提供商，再获取模型"
            );
            if stored {
                request["provider"] = json!(id);
            }
            if let Some(k) = supplied {
                request["apiKey"] = json!(k);
            }
            let mut models = rpc(
                &conn,
                "llm/discoverModels",
                json!({"settingsNs":NS,"request":request}),
            )
            .await?;
            for m in models
                .as_array_mut()
                .ok_or_else(|| anyhow!("模型列表无效"))?
            {
                ensure!(m.is_object(), "模型列表无效");
                m["source"] = json!("remote");
                if let Some(input) = m.as_object_mut().and_then(|v| v.remove("inputModalities")) {
                    m["input"] = input;
                }
            }
            return Ok(json!({"models":models}));
        }
        ensure!(settings["writable"] == true, "DSH 配置只读");
        ensure!(
            params["revision"].as_u64() == Some(revision(view, &parked)?),
            "配置已变化，请刷新后重试"
        );
        ensure!(
            route_id(&id) && view["base"]["providers"][&id].is_null(),
            "无效或保留的提供商 ID"
        );
        let (active, backup) = if oauth_save {
            oauth::save(&conn, view, old, &params).await?
        } else if delete {
            ensure!(old.is_object(), "提供商不存在");
            (Value::Null, Value::Null)
        } else {
            let (active, mut backup) = split(profile(old, d, key, &id)?);
            copy_metadata(d, &mut backup);
            let remote: Vec<_> = d["models"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|m| m["source"] == "remote")
                .filter_map(|m| m["id"].as_str())
                .collect();
            if !remote.is_empty() {
                backup["remoteModelIds"] = json!(remote);
            }
            (active, backup)
        };
        let previous = parked.clone();
        if backup.is_null() {
            parked.as_object_mut().unwrap().remove(&id);
        } else {
            parked[&id] = backup;
        }
        let op = if active.is_null() {
            json!({"op":"unset","path":["providers",id]})
        } else {
            json!({"op":"set","path":["providers",id],"value":active})
        };
        let save = |v: &Value| crate::store::write_atomic(&path, &serde_json::to_vec(v)?, true);
        if previous != parked {
            save(&parked)?;
        }
        let updated = match rpc(
            &conn,
            "settings/mutate",
            json!({"ns":NS,"ops":[op],"expectedRevision":view["revision"]}),
        )
        .await
        {
            Ok(v) => v,
            Err(e) => {
                if previous != parked {
                    save(&previous)?;
                }
                return Err(e);
            }
        };
        if oauth_save {
            self.catalog.refresh(conn.clone());
            return oauth::list(&conn, &updated, &parked).await;
        }
        let reference = key_ref(&id, &d["protocol"], &d["baseURL"]);
        let previous_ref = key_ref(&id, &old["api"], &old["baseURL"]);
        let secret = if !delete && key.is_some_and(|s| !s.is_empty()) {
            rpc(
                &conn,
                "credentials/set",
                json!({"ref":reference,"value":key}),
            )
            .await
        } else {
            Ok(Value::Null)
        };
        let secret = if secret.is_ok()
            && (delete || key == Some("") || (key.is_some() && reference != previous_ref))
            && old["apiKeyEnv"] == previous_ref
            && !rows
                .iter()
                .any(|(other, p)| other != &id && p["apiKeyEnv"] == previous_ref)
        {
            rpc(&conn, "credentials/unset", json!({"ref":previous_ref})).await
        } else {
            secret
        };
        self.catalog.refresh(conn.clone());
        if secret.is_err() {
            bail!("配置已保存，但凭据更新失败，请刷新后重试");
        }
        snapshot(&conn, &updated, &parked).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserve_unknown_and_restore_disabled() {
        let old = json!({"api":"openai-completions","baseURL":"https://example.org","headers":{"x-a":"secret"},"extra":22,"models":[{"id":"a","future":42}]});
        let mut draft = json!({"protocol":"openai-completions","baseURL":"https://example.org","enabled":true,"headers":{"x-a":""},"models":[{"id":"a","enabled":false},{"id":"b","inputModalities":["text"]}]});
        let p = profile(&old, &draft, None, "demo").unwrap();
        let (active, backup) = split(p.clone());
        assert_eq!(active["extra"], 22);
        assert_eq!(active["headers"], old["headers"]);
        assert_eq!(active["models"], json!([{"id":"b","input":["text"]}]));
        assert_eq!(
            routes(
                &json!({"user":{"providers":{"demo":active}}}),
                &json!({"demo":backup})
            )["demo"],
            p
        );
        assert_ne!(
            key_ref("demo", &old["api"], &old["baseURL"]),
            key_ref("demo", &old["api"], &json!("https://other.example"))
        );
        draft["baseURL"] = json!("https://other.example");
        assert!(profile(&old, &draft, None, "demo").is_err());
    }
    #[tokio::test]
    async fn host_round_trip() {
        use axum::{
            Json, Router,
            routing::{get, post},
        };
        use std::sync::{Arc, Mutex};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let state = Arc::new(Mutex::new(
            json!({"ns":NS,"revision":7,"user":{"providers":{}}}),
        ));
        let app = Router::new()
            .route(
                "/",
                get(|| async {
                    (
                        axum::http::StatusCode::SEE_OTHER,
                        [("set-cookie", "dsh-auth-test=local; Path=/")],
                        "",
                    )
                }),
            )
            .route(
                "/api/{*method}",
                post(move |Json(req): Json<Value>| {
                    let state = state.clone();
                    async move {
                        let mut view = state.lock().unwrap();
                        let a = &req["payload"]["args"];
                        assert!(!a.to_string().contains("local-only-"));
                        assert!(!a.to_string().contains("\"source\""));
                        assert!(!a.to_string().contains("remoteModelIds"));
                        let value = match req["method"].as_str().unwrap() {
                            "settings/describe" => json!({"writable":true,"namespaces":[*view]}),
                            "settings/mutate" => {
                                assert_eq!(a["ns"], NS);
                                assert_eq!(a["expectedRevision"], view["revision"]);
                                let op = &a["ops"][0];
                                assert_eq!(op["path"], json!(["providers", "demo"]));
                                assert!(!op.to_string().contains("typed-secret"));
                                if op["op"] == "set" {
                                    view["user"]["providers"]["demo"] = op["value"].clone();
                                } else {
                                    view["user"]["providers"] = json!({});
                                }
                                view["revision"] = json!(view["revision"].as_u64().unwrap() + 1);
                                view.clone()
                            }
                            "credentials/set" => {
                                assert_eq!(
                                    a,
                                    &json!({"ref":key_ref("demo",&json!("openai-completions"),&json!("https://example.org")),"value":"typed-secret"})
                                );
                                Value::Null
                            }
                            "credentials/describe" => {
                                if a["refs"] == json!(["UNREADABLE"]) {
                                    return Json(json!({"rpcId":req["rpcId"],"result":{"ok":false,"error":"unavailable"}}));
                                }
                                json!({(key_ref("demo",&json!("openai-completions"),&json!("https://example.org"))):{"configured":true}})
                            }
                            "credentials/unset" => {
                                assert_eq!(a["ref"], key_ref("demo",&json!("openai-completions"),&json!("https://example.org")));
                                Value::Null
                            }
                            "llm/discoverModels" => {
                                assert_eq!(a["settingsNs"], NS);
                                assert_eq!(a["request"]["provider"], "demo");
                                json!([{"id":"m","inputModalities":["text"]}])
                            }
                            "models/catalog" | "agentPresets/list" => json!({}),
                            _ => panic!("unexpected RPC"),
                        };
                        Json(json!({"rpcId":req["rpcId"],"result":{"ok":true,"value":value}}))
                    }
                }),
            );
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let temp = tempfile::tempdir().unwrap();
        let service = DshNshService::new(temp.path().to_owned(), "test".into(), 4820).unwrap();
        *service.connection.write().await = Some(
            DshConnection::connect(&origin, "fixture", true)
                .await
                .unwrap(),
        );
        let unknown = snapshot(
            &service.host_connection().await.unwrap(),
            &json!({"revision":1,"user":{"providers":{"demo":{"apiKeyEnv":"UNREADABLE"}}}}),
            &json!({}),
        )
        .await
        .unwrap();
        assert!(unknown["providers"][0].get("hasApiKey").is_none());
        let start = service
            .providers("providers/list", json!({}))
            .await
            .unwrap();
        let create = json!({"revision":start["revision"],"apiKey":"typed-secret","provider":{"id":"demo","description":"local-only-description","logo":"local-only-logo","enabled":true,"protocol":"openai-completions","baseURL":"https://example.org","headers":{"x-a":"hidden-header"},"models":[{"id":"m","source":"remote"},{"id":"manual"}]}});
        let saved = service
            .providers("providers/save", create.clone())
            .await
            .unwrap();
        assert!(service.providers("providers/save", create).await.is_err());
        assert!(!saved.to_string().contains("hidden-header"));
        assert_eq!(saved["providers"][0]["hasApiKey"], true);
        assert_eq!(
            saved["providers"][0]["description"],
            "local-only-description"
        );
        assert_eq!(saved["providers"][0]["logo"], "local-only-logo");
        assert_eq!(saved["providers"][0]["models"][0]["source"], "remote");
        assert!(saved["providers"][0]["models"][1].get("source").is_none());
        assert_eq!(
            service
                .providers("providers/list", json!({}))
                .await
                .unwrap(),
            saved
        );
        let mut draft = saved["providers"][0].clone();
        let found = service
            .providers("providers/discover", json!({"provider":draft}))
            .await
            .unwrap();
        assert_eq!(found["models"][0]["input"], json!(["text"]));
        assert_eq!(found["models"][0]["source"], "remote");
        draft["enabled"] = json!(false);
        let off = service
            .providers(
                "providers/save",
                json!({"revision":saved["revision"],"provider":draft}),
            )
            .await
            .unwrap();
        assert_eq!(off["providers"][0], draft);
        let deleted = service
            .providers(
                "providers/delete",
                json!({"revision":off["revision"],"id":"demo"}),
            )
            .await
            .unwrap();
        assert_eq!(deleted["providers"], json!([]));
        let file = std::fs::read_dir(service.store.root())
            .unwrap()
            .flatten()
            .find(|f| {
                f.file_name()
                    .to_string_lossy()
                    .starts_with("disabled-providers-")
            })
            .unwrap();
        assert_eq!(std::fs::read_to_string(file.path()).unwrap(), "{}");
        server.abort();
    }
    #[test]
    fn metadata_coexists_with_disabled_models() {
        let mut parked = json!({"disabled":[{"index":0}]});
        copy_metadata(
            &json!({"description":"custom","logo":"icon","api":"hidden"}),
            &mut parked,
        );
        assert_eq!(
            parked,
            json!({"disabled":[{"index":0}],"description":"custom","logo":"icon"})
        );
        let mut empty = Value::Null;
        copy_metadata(&json!({"description":"  ","logo":""}), &mut empty);
        assert!(empty.is_null());
    }
    #[test]
    fn chat_routes_keep_non_chat_selections_in_the_companion() {
        let draft = json!({"protocol":"openai-completions","baseURL":"https://api.openai.com/v1","enabled":true,"models":[
            {"id":"whisper-1","input":["audio"],"enabled":true},
            {"id":"gpt","input":["text","image","audio"],"type":"chat","enabled":true},
            {"id":"embed","input":["text"],"type":"embedding","enabled":true},
            {"id":"transcribe","input":["audio"],"type":"asr","enabled":false}
        ]});
        let route = profile(&Value::Null, &draft, Some("fixture"), "openai").unwrap();
        let (active, backup) = split(route.clone());
        assert_eq!(
            active["models"],
            json!([{"id":"gpt","input":["text","image"]}])
        );
        assert_eq!(active["apiKeyEnv"], route["apiKeyEnv"]);
        let mut restored = routes(
            &json!({"user":{"providers":{"openai":active}}}),
            &json!({"openai":backup}),
        );
        let mut restored = restored.remove("openai").unwrap();
        for i in [0, 2, 3] {
            assert_eq!(restored["models"][i], route["models"][i]);
        }
        restored["models"][1]["enabled"] = json!(false);
        let (inactive, saved) = split(restored.clone());
        assert!(inactive.is_null());
        assert_eq!(saved["profile"], restored);
    }
    #[test]
    fn no_empty_catalog_fallback() {
        let (active, backup) = split(json!({"enabled":true,"models":[{"id":"a","enabled":false}]}));
        assert!(active.is_null());
        assert!(backup["profile"].is_object());
    }
}

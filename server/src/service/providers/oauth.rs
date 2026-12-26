use super::*;
const ROUTES: [(&str, &str); 3] = [
    ("chatgpt", "openai-codex"),
    ("githubcopilot", "github-copilot"),
    ("supergrok", "xai"),
];
const UNAVAILABLE: &str = "OAuth 服务不可用，请重启应用管理的 DSH 并检查登录支持";

pub(super) fn reserved(id: &str) -> bool {
    ROUTES.iter().any(|(_, route)| *route == id)
}
pub(super) fn route(p: &Value) -> Result<&'static str> {
    ROUTES
        .iter()
        .find(|(id, _)| p["id"] == *id)
        .map(|(_, route)| *route)
        .ok_or_else(|| anyhow!("未知 OAuth 提供商"))
}
pub(super) fn conflict(view: &Value, route: &str, old: &Value) -> bool {
    !view["base"]["providers"][route].is_null()
        || ["apiKeyEnv", "baseURL", "api"]
            .iter()
            .any(|k| !old[*k].is_null())
        || ["headers", "modelOverrides"]
            .iter()
            .any(|k| old[*k].as_object().is_some_and(|o| !o.is_empty()))
}
async fn post(conn: &DshConnection, body: Value) -> Result<Value> {
    timeout(
        Duration::from_secs(15),
        conn.http_request("POST", "/api/nsh-oauth", Some(body)),
    )
    .await
    .map_err(|_| anyhow!("OAuth 服务超时"))?
    .map_err(|_| anyhow!("OAuth 操作失败，登录可能已过期或服务不可用"))
}
fn project(reply: &Value) -> Result<Value> {
    let status = require_str(reply, "status")?;
    ensure!(
        matches!(
            status.as_str(),
            "success" | "pending" | "failed" | "cancelled"
        ),
        "{UNAVAILABLE}"
    );
    let mut out = json!({"status":status,"attemptId":require_str(reply,"attemptId")?});
    if status == "pending" {
        if let Some(url) = reply["url"]
            .as_str()
            .and_then(|v| url::Url::parse(v).ok())
            .filter(|u| {
                u.scheme() == "https"
                    && u.password().is_none()
                    && u.username().is_empty()
                    && u.fragment().is_none()
                    && !u.query_pairs().any(|(k, _)| k.ends_with("token"))
            })
        {
            out["url"] = json!(url.as_str());
        }
        if let Some(code) = reply["code"].as_str().filter(|s| s.len() <= 64) {
            out["code"] = json!(code);
        }
        let prompt = &reply["prompt"];
        if let Some(kind @ ("select" | "secret" | "text")) = prompt["kind"].as_str() {
            out["prompt"] = json!({"kind":kind,"message":require_str(prompt,"message")?});
            if kind == "select" {
                out["prompt"]["options"] = Value::Array(
                    prompt["options"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|o| {
                            Some(json!({"id":o["id"].as_str()?,"label":o["label"].as_str()?}))
                        })
                        .collect(),
                );
            }
        }
    } else if status == "failed" {
        out["message"] = json!("授权失败，请重新登录");
    }
    Ok(out)
}
pub(super) async fn command(conn: &DshConnection, action: &str, p: &Value) -> Result<Value> {
    route(p)?;
    let op = match action {
        "providers/oauthStart" => "start",
        "providers/oauthCancel" => "cancel",
        "providers/oauthPoll" => "poll",
        "providers/oauthAnswer" => "answer",
        "providers/oauthLogout" => "logout",
        _ => bail!("未知操作"),
    };
    let mut args = json!({"action":op,"id":p["id"]});
    if !matches!(op, "start" | "logout") {
        args["attemptId"] = json!(require_str(p, "attemptId")?);
    }
    if op == "answer" {
        args["answer"] = json!(require_str(p, "answer")?);
    }
    let response = post(conn, args).await?;
    if op == "logout" {
        ensure!(response["ok"] == true, "{UNAVAILABLE}");
        return Ok(Value::Null);
    }
    project(&response)
}
async fn catalog(conn: &DshConnection, route: &str) -> Result<Vec<Value>> {
    let models = rpc(
        conn,
        "llm/discoverModels",
        json!({"settingsNs":NS,"request":{"provider":route}}),
    )
    .await?;
    let rows = models
        .as_array()
        .ok_or_else(|| anyhow!("无法获取 OAuth 模型列表"))?;
    ensure!(!rows.is_empty(), "OAuth 模型列表为空");
    Ok(rows.clone())
}
fn choices(old: &Value, catalog: &[Value]) -> Vec<Value> {
    let saved = old["models"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let mut seen = BTreeSet::new();
    let mut rows = vec![];
    for m in catalog.iter().chain(saved) {
        let Some(id) = m["id"].as_str() else { continue };
        if !seen.insert(id) {
            continue;
        }
        let prev = saved.iter().find(|m| m["id"] == id);
        let mut row =
            json!({"id":id,"enabled":prev.map_or(saved.is_empty(),|m|m["enabled"]!=false)});
        for k in MODEL_FIELDS {
            if let Some(v) = prev.and_then(|m| m.get(k)).or_else(|| m.get(k)) {
                row[k] = v.clone();
            }
        }
        if row["input"].is_null() && m["inputModalities"].is_array() {
            row["input"] = m["inputModalities"].clone();
        }
        rows.push(row);
    }
    rows
}
pub(super) async fn list(conn: &DshConnection, view: &Value, parked: &Value) -> Result<Value> {
    let rows = routes(view, parked);
    let statuses = post(conn, json!({"action":"list"}))
        .await
        .unwrap_or_default();
    let providers = futures_util::future::join_all(ROUTES.map(|(id, route)| {
        let state = statuses["providers"]
            .as_array()
            .and_then(|s| s.iter().find(|v| v["id"] == id))
            .unwrap_or(&Value::Null);
        let old = rows.get(route).unwrap_or(&Value::Null);
        async move {
            let catalog = catalog(conn, route).await;
            let blocked = conflict(view, route, old);
            let available = state["available"] == true && !blocked && catalog.is_ok();
            let mut item = json!({
                "id": id, "route": route, "authorized": state["authorized"] == true,
                "available": available, "enabled": old["enabled"] == true,
                "models": choices(old, &catalog.unwrap_or_default())
            });
            if !available {
                item["message"] = json!(if blocked {
                    "此路由已有自定义配置，无法切换为 OAuth"
                } else {
                    UNAVAILABLE
                });
            }
            item
        }
    }))
    .await;
    Ok(json!({"providers":providers,"revision":revision(view,parked)?}))
}
fn selection(old: &Value, params: &Value, models: &[Value]) -> Result<Value> {
    let enabled = params["enabled"]
        .as_bool()
        .ok_or_else(|| anyhow!("缺少启用状态"))?;
    let mut selected = BTreeSet::new();
    let mut seen = BTreeSet::new();
    let choices = choices(old, models);
    for m in params["models"]
        .as_array()
        .ok_or_else(|| anyhow!("缺少模型列表"))?
    {
        let id = require_str(m, "id")?;
        ensure!(
            seen.insert(id.clone()) && choices.iter().any(|row| row["id"] == id),
            "未知或重复的 OAuth 模型"
        );
        if m["enabled"] != false {
            selected.insert(id);
        }
    }
    let mut profile = if old.is_object() {
        old.clone()
    } else {
        json!({})
    };
    profile["enabled"] = json!(enabled);
    profile["models"] = Value::Array(
        choices
            .iter()
            .map(|row| {
                let mut model = old["models"]
                    .as_array()
                    .and_then(|ms| ms.iter().find(|m| m["id"] == row["id"]))
                    .cloned()
                    .unwrap_or_else(|| json!({"id":row["id"]}));
                model["enabled"] = json!(selected.contains(row["id"].as_str().unwrap()));
                model
            })
            .collect(),
    );
    Ok(profile)
}
pub(super) async fn save(
    conn: &DshConnection,
    view: &Value,
    old: &Value,
    p: &Value,
) -> Result<(Value, Value)> {
    let route = route(p)?;
    ensure!(!conflict(view, route, old), "此路由已有自定义配置");
    let statuses = post(conn, json!({"action":"list"})).await?;
    ensure!(
        statuses["providers"].as_array().is_some_and(|rows| rows
            .iter()
            .any(|m| m["id"] == p["id"] && m["available"] == true)),
        "{UNAVAILABLE}"
    );
    let models = catalog(conn, route).await?;
    Ok(split(selection(old, p, &models)?))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "requires installed DSH via DSH_BIN; launches disposable Host, lists capabilities only"]
    async fn isolated_oauth_host_list() -> Result<()> {
        ensure!(
            std::env::var_os("DSH_BIN").is_some_and(|p| std::path::Path::new(&p).is_file()),
            "set DSH_BIN to installed CLI"
        );
        let home = tempfile::tempdir()?;
        let service = DshNshService::new(home.path().to_owned(), "oauth-test".into(), 4820)?;
        let result = async {
            service.ensure_dsh_connected(false).await?;
            service.providers("providers/oauthList", json!({})).await
        }
        .await;
        service.stop_dsh().await?;
        let response = result?;
        let rows = response["providers"].as_array().unwrap();
        assert_eq!(rows.len(), 3);
        for row in rows {
            eprintln!(
                "{}: available={}, authorized={}, models={}",
                row["id"],
                row["available"],
                row["authorized"],
                row["models"].as_array().unwrap().len()
            );
        }
        assert!(
            rows.iter()
                .all(|row| row["available"] == true && row["authorized"] == false)
        );
        Ok(())
    }
    #[test]
    fn only_native_selection_is_written() {
        let old = json!({"custom":true,"models":[{"id":"a","future":3}]});
        let catalog = [json!({"id":"a"}), json!({"id":"b"})];
        let p = json!({"enabled":true,"baseURL":"https://invalid","models":[{"id":"a","apiKey":"no"},{"id":"b","enabled":false}]});
        let (active, backup) = split(selection(&old, &p, &catalog).unwrap());
        assert_eq!(active, old);
        assert_eq!(backup["disabled"][0]["model"]["id"], "b");
        let off = selection(&old, &json!({"enabled":true,"models":[]}), &catalog).unwrap();
        assert!(split(off).0.is_null());
        assert!(conflict(
            &Value::Null,
            "xai",
            &json!({"baseURL":"https://invalid"})
        ));
        assert!(
            selection(
                &old,
                &json!({"enabled":true,"models":[{"id":"foreign"}]}),
                &catalog
            )
            .is_err()
        );
    }
    #[test]
    fn secrets_never_leave_host() {
        let reply = json!({"attemptId":"a","status":"pending","url":"https://example.org/?access_token=private","raw":"private","prompt":{"kind":"select","message":"choose","options":[{"id":"1","label":"Device","secret":"private"}]}});
        let out = project(&reply).unwrap();
        assert!(!out.to_string().contains("private"));
        assert_eq!(out["prompt"]["options"][0]["id"], "1");
        assert!(route(&json!({"id":"untrusted"})).is_err());
    }
}

use super::{DshConnection, DshNshService, require_str};
use anyhow::{Result, anyhow, bail, ensure};
use serde_json::{Value, json};
use tokio::time::{Duration, timeout};
use uuid::Uuid;

#[cfg(test)]
mod tests;

impl DshNshService {
    pub(super) async fn management(&self, action: &str, params: Value) -> Result<Value> {
        if action == "plugins/installProgress" {
            return Ok(self.plugin_install_progress());
        }
        let conn = self.host_connection().await?;
        let remote = self.active_gateway.lock().unwrap().is_some();
        self.management_request(conn, action, params, remote).await
    }

    async fn management_request(
        &self, conn: DshConnection, action: &str, params: Value, remote: bool,
    ) -> Result<Value> {
        if action == "plugins/extension" {
            ensure!(!remote, "Extension packages require a paired NSH host");
            let _writer = self.plugin_write.lock().await;
            let dir = self
                .dsh_home
                .join("profiles")
                .join(self.runtime.status().profile);
            let name = require_str(&params, "name")?;
            return Ok(
                super::plugin_install::extension::artifact(&dir, &name)?.unwrap_or(Value::Null)
            );
        }
        let local_plugin_write = !remote
            && matches!(
                action,
                "plugins/install"
                    | "plugins/update"
                    | "plugins/toggle"
                    | "plugins/toggleBundle"
                    | "plugins/remove"
            );
        let _writer;
        if local_plugin_write {
            _writer = self.plugin_write.lock().await;
            let profile = self.runtime.status().profile;
            let dir = self.dsh_home.join("profiles").join(&profile);
            check_profile_lock(&dir.join("package.json.lock"), &profile).await?;
            super::repair_profile(&self.dsh_home, &dir).await?;
            if action == "plugins/install" {
                return self.install_plugin_smart(&conn, &profile, &params).await;
            }
            if action == "plugins/remove"
                && let Some(result) = self.remove_local_plugin(&conn, &profile, &require_str(&params, "name")?).await?
            {
                return Ok(result);
            }
        }
        if matches!(
            action,
            "plugins/checkUpdate" | "plugins/release" | "plugins/update"
        ) {
            return self.plugin_update(&conn, action, &params, remote).await;
        }
        if matches!(action, "plugins/toggle" | "plugins/toggleBundle") && params["enabled"] == true
        {
            if !remote && action == "plugins/toggleBundle" {
                ensure!(
                    !crate::plugin_guard::standalone_app(&require_str(&params, "name")?),
                    "plugins/incompatible-version"
                );
            }
            let rows = timeout(
                Duration::from_secs(30),
                conn.rpc_call("pluginManager/listBundles", json!({})),
            )
            .await??;
            let blocked = self.incompatible_plugins(remote)?;
            let rows = rows
                .as_array()
                .ok_or_else(|| anyhow!("plugins/invalid-inventory"))?;
            ensure!(
                !rows.iter().any(|bundle| {
                    let target = if action == "plugins/toggleBundle" {
                        bundle["name"] == params["name"]
                    } else {
                        bundle["rows"].as_array().is_some_and(|entries| {
                            entries.iter().any(|r| r["entryId"] == params["id"])
                        })
                    };
                    target
                        && ((!remote
                            && bundle["name"]
                                .as_str()
                                .is_some_and(crate::plugin_guard::standalone_app))
                            || bundle["error"]["code"] == "incompatible-version"
                            || blocked.iter().any(|name| bundle["name"] == *name))
                }),
                "plugins/incompatible-version"
            );
        }
        let watch = match action {
            "mcp/list" => Some("connectors/watchServers"),
            "mcp/status" => Some("mcpManager/watch"),
            _ => None,
        };
        if let Some(endpoint) = watch {
            return timeout(Duration::from_secs(15), first_snapshot(&conn, endpoint))
                .await
                .map_err(|_| anyhow!("{endpoint}: timed out waiting for a snapshot"))?;
        }
        let mut params = params;
        // Review the compatible exact target before the UI asks for consent.
        if action == "plugins/inspect" {
            let spec = require_str(&params, "spec")?;
            let resolved = self
                .resolve_compatible_spec(&conn, spec.trim(), &params["registry"], remote)
                .await;
            match resolved {
                Ok(target) => params["spec"] = target.into(),
                Err(error) => {
                    let problem = match error.to_string().as_str() {
                        "plugins/registry-unavailable" => "network",
                        "plugins/unknown-engine" => "unknown-engine",
                        "plugins/no-compatible-version" => "incompatible-version",
                        _ => return Err(error),
                    };
                    return Ok(json!({"status":"refused", "problem":problem}));
                }
            }
        }
        let (endpoint, args) = request(action, &params)?;
        let seconds = match endpoint {
            "pluginManager/installBundle" | "pluginManager/waitForInstall" => 30 * 60,
            "pluginManager/removeBundle" => 10 * 60,
            "pluginManager/cancelInstall" => 5 * 60,
            _ => 30,
        };
        let _slot = match action {
            "plugins/bundles" | "plugins/list" if params["background"] == true => {
                conn.wait_for_first_snapshot().await;
                conn.background_read().await
            }
            _ => None,
        };
        let mut value = timeout(Duration::from_secs(seconds), conn.rpc_call(endpoint, args))
            .await
            .map_err(|_| anyhow!("{endpoint}: timed out waiting for the Host"))??;
        if action == "plugins/inspect" && value["status"] == "accepted" {
            super::plugin_install::verify_inspection(&params, &value)?;
        }
        if local_plugin_write && action == "plugins/toggleBundle" && params["enabled"] == true {
            self.diagnose_activation(&require_str(&params, "name")?, &mut value);
        }
        if action == "plugins/bundles"
            && !remote
            && let Some(rows) = value.as_array_mut()
        {
            let blocked = self.incompatible_plugins(false).unwrap_or_default();
            let dir = self.dsh_home.join("profiles").join(self.runtime.status().profile);
            super::plugin_install::profile::fill_missing_versions(&dir, rows);
            super::plugin_install::extension::annotate(&dir, rows);
            for row in rows {
                if row["name"]
                    .as_str()
                    .is_some_and(crate::plugin_guard::standalone_app)
                    || blocked.iter().any(|name| row["name"] == *name)
                {
                    row["incompatible"] = true.into();
                }
            }
        }
        response(action, endpoint, &params, value)
    }

    fn incompatible_plugins(&self, remote: bool) -> Result<Vec<String>> {
        let status = self.runtime.status();
        if !remote && let Some(version) = status.dsh_version {
            return crate::plugin_guard::incompatible(
                &self.dsh_home.join("profiles").join(status.profile),
                &version,
            );
        }
        Ok(Vec::new())
    }
}

// DSH creates the lock before writing its PID. Give a live writer a chance
// to finish that step. An incomplete lock cannot be reclaimed by the Host;
// submitting a mutation would leave it queued even after our RPC times out.
// Never remove a lock or interfere with DSH's own dead-PID recovery.
async fn check_profile_lock(path: &std::path::Path, profile: &str) -> Result<()> {
    let empty = || std::fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.len() == 0);
    if empty() {
        tokio::time::sleep(Duration::from_millis(250)).await;
        ensure!(
            !empty(),
            "plugins/incomplete-profile-lock: 配置 {profile} 的 package.json.lock 为空，未提交插件变更。请等待其他安装完成后重试；若仍失败，请关闭所有使用此配置的 DSH 进程并联系管理员检查写锁。"
        );
    }
    Ok(())
}

fn fields(params: &Value, keys: &[&str]) -> Value {
    let mut result = json!({});
    for &key in keys {
        if !params[key].is_null() {
            result[key] = params[key].clone();
        }
    }
    result
}

fn enabled(p: &Value) -> Result<bool> {
    p["enabled"]
        .as_bool()
        .ok_or_else(|| anyhow!("missing required boolean `enabled`"))
}

type Call = (&'static str, Value);

fn request(action: &str, p: &Value) -> Result<Call> {
    let call = match action {
        "schedules/list" => ("schedule/catalog", json!({})),
        "schedules/deleteInactive" => ("schedule/deleteInactive", json!({})),
        "schedules/save" | "schedules/delete" | "schedules/run" | "schedules/history" => {
            return schedule_request(action, p);
        }
        "mcp/save" => {
            require_str(p, "revision")?;
            ensure!(p["draft"].is_object(), "missing MCP draft");
            if !p["id"].is_null() {
                require_str(p, "id")?;
            }
            // Credential references and user-entered secrets go only to the Host.
            (
                "connectors/saveServer",
                fields(p, &["draft", "revision", "id"]),
            )
        }
        "mcp/delete" | "mcp/toggle" => {
            let mut args =
                json!({"id":require_str(p,"id")?, "revision":require_str(p,"revision")?});
            if action == "mcp/toggle" {
                args["enabled"] = enabled(p)?.into();
                ("connectors/setServerEnabled", args)
            } else {
                ("connectors/removeServer", args)
            }
        }
        "mcp/scanImports" => ("connectors/scanImports", json!({})),
        "mcp/importDetected" => {
            let items = p["picks"]
                .as_array()
                .ok_or_else(|| anyhow!("missing MCP import picks"))?;
            let mut picks = Vec::with_capacity(items.len());
            for item in items {
                picks.push(
                    json!({"id":require_str(item,"id")?, "digest":require_str(item,"digest")?}),
                );
            }
            ("connectors/importServers", json!({"picks":picks}))
        }
        "mcp/restart" => ("mcpManager/restart", json!({"name":require_str(p,"name")?})),
        "mcp/probe" => ("mcpManager/probe", json!({"name":require_str(p,"name")?})),
        "plugins/list" => ("pluginManager/listPlugins", json!({})),
        "plugins/bundles" | "plugins/market" => ("pluginManager/listBundles", json!({})),
        "plugins/toggle" => (
            "pluginManager/setPluginEnabled",
            json!({"id":require_str(p,"id")?,"enabled":enabled(p)?}),
        ),
        "plugins/toggleBundle" => (
            "pluginManager/setBundleEnabled",
            json!({"name":require_str(p,"name")?,"enabled":enabled(p)?}),
        ),
        "plugins/remove" => (
            "pluginManager/removeBundle",
            json!({"name":require_str(p,"name")?}),
        ),
        "plugins/inspect" | "plugins/install" => {
            let (endpoint, mut options) = if action == "plugins/inspect" {
                ("pluginManager/inspect", fields(p, &["registry"]))
            } else {
                (
                    "pluginManager/installBundle",
                    fields(
                        p,
                        &[
                            "requestId",
                            "enabled",
                            "saveExact",
                            "approvedBuilds",
                            "registry",
                        ],
                    ),
                )
            };
            let spec = require_str(p, "spec")?;
            if action == "plugins/install"
                && let Some(expected) = super::plugin_install::expected_package(&spec, p)?
            {
                options["expected"] = json!(expected);
            }
            let mut args = json!({"spec":spec});
            if options != json!({}) {
                args["options"] = options;
            }
            (endpoint, args)
        }
        "plugins/waitForInstall" => (
            "pluginManager/waitForInstall",
            json!({"requestId":require_str(p,"requestId")?}),
        ),
        "plugins/cancelInstall" => (
            "pluginManager/cancelInstall",
            json!({"requestId":require_str(p,"requestId")?}),
        ),
        "plugins/registries" => ("pluginManager/registries", json!({})),
        _ => bail!("unsupported management action: {action}"),
    };
    Ok(call)
}

fn schedule_request(action: &str, p: &Value) -> Result<Call> {
    let task = &p["task"];
    if action == "schedules/save" && task.is_null() {
        ensure!(
            p["id"].is_null() && p["patch"].is_null(),
            "editing requires the catalog task"
        );
        require_str(p, "title")?;
        require_str(p, "prompt")?;
        ensure!(
            p["timing"].is_object() && p["target"].is_object(),
            "missing schedule timing or target"
        );
        let request = fields(p, &["title", "prompt", "timing", "target"]);
        return Ok(("schedule/create", json!({"request":request})));
    }
    let id = require_str(task, "id")?;
    let mut req = json!({"id":id});
    let legacy = task["target"].is_null();
    if legacy {
        req["sessionId"] = require_str(task, "sessionId")?.into();
    } else {
        ensure!(
            matches!(
                task["target"]["kind"].as_str(),
                Some("session" | "new_once" | "new")
            ),
            "unsupported schedule target"
        );
    }
    let endpoint = match action {
        "schedules/history" => {
            req["limit"] = p.get("limit").cloned().unwrap_or(json!(20));
            if !p["before"].is_null() {
                req["before"] = p["before"].clone();
            }
            "schedule/history"
        }
        "schedules/run" if legacy => {
            req = json!({
                "sessionId":req["sessionId"], "mode":"queue", "requestId":Uuid::new_v4().to_string(),
                "content":[{"type":"text","text":require_str(task,"prompt")?}]
            });
            if !p["timeZone"].is_null() {
                req["clientTimeZone"] = p["timeZone"].clone();
            }
            "session/prompt"
        }
        "schedules/run" => "schedule/run",
        "schedules/delete" if legacy => "schedule/delete",
        "schedules/delete" | "schedules/save" if !legacy => {
            // Always compare against what was displayed, even if that revision
            // was null. Refreshing it here would overwrite a concurrent edit.
            req["expectedUpdatedAt"] = task["updatedAt"].clone();
            if action == "schedules/delete" {
                req["action"] = "delete".into();
            } else {
                ensure!(p["patch"].is_object(), "missing schedule patch");
                req["action"] = "update".into();
                req["patch"] = p["patch"].clone();
            }
            "schedule/edit"
        }
        "schedules/save" => {
            let patch = p["patch"]
                .as_object()
                .ok_or_else(|| anyhow!("missing schedule patch"))?;
            let mut expected = task.as_object().unwrap().clone();
            for field in ["sessionId", "status", "lastDelivery"] {
                expected.remove(field);
            }
            req["expected"] = expected.into();
            for (key, value) in patch {
                let field = match key.as_str() {
                    "title" | "prompt" => key.as_str(),
                    "timing" => "change",
                    _ => bail!("legacy schedule/update does not support `{key}`"),
                };
                if !value.is_null() {
                    req[field] = value.clone();
                }
            }
            "schedule/update"
        }
        _ => bail!("unsupported schedule action: {action}"),
    };
    Ok((endpoint, json!({"request":req})))
}

fn response(action: &str, endpoint: &str, p: &Value, mut value: Value) -> Result<Value> {
    if endpoint.starts_with("schedule/")
        && let Some(code) = value["code"].as_str()
    {
        if action == "schedules/delete" && code == "schedule_not_found" {
            return Ok(false.into());
        }
        bail!(
            "{endpoint}: {code}: {}",
            value["message"].as_str().unwrap_or(code)
        );
    }
    match action {
        "schedules/list" | "plugins/list" | "plugins/bundles" | "mcp/scanImports"
        | "mcp/importDetected" => {
            ensure!(value.is_array(), "{endpoint}: invalid list");
        }
        "schedules/delete" => {
            ensure!(
                value["deleted"].is_boolean(),
                "{endpoint}: missing deletion result"
            );
            return Ok(value["deleted"].take());
        }
        "schedules/history" => ensure!(value["records"].is_array(), "{endpoint}: missing records"),
        "schedules/run" if endpoint == "session/prompt" => return Ok(Value::Null),
        "schedules/save" | "schedules/run" => {
            if endpoint == "schedule/update" {
                ensure!(
                    value["record"].is_object(),
                    "schedule/update: missing record"
                );
                let mut record = value["record"].take();
                for key in ["sessionId", "status", "lastDelivery"] {
                    if let Some(v) = p["task"].get(key) {
                        record[key] = v.clone();
                    }
                }
                value = record;
            }
            require_str(&value, "id")?;
            ensure!(
                endpoint == "schedule/create" || value["id"] == p["task"]["id"],
                "{endpoint}: wrong task id"
            );
        }
        "plugins/market" => {
            // On-demand entries have an exact Host-provided installation spec.
            let bundles = value
                .as_array_mut()
                .ok_or_else(|| anyhow!("{endpoint}: invalid catalog"))?;
            bundles.retain(|b| {
                b["official"] == true
                    && b["installed"] != true
                    && b["availability"] == "missing"
                    && b["installTarget"]["spec"].is_string()
            });
        }
        "plugins/waitForInstall" if value.is_null() => {}
        "plugins/toggle"
        | "plugins/toggleBundle"
        | "plugins/install"
        | "plugins/remove"
        | "plugins/waitForInstall" => {
            // Keep failed, cancelled, restart-required and pendingBuilds distinct.
            ensure!(
                value["application"].is_string(),
                "{endpoint}: missing application result"
            );
        }
        _ => {}
    }
    Ok(value)
}

// The gateway can be ready before the Connectors plugin finishes loading.
// Only retry a missing read endpoint, never a write or a Host refusal.
async fn first_snapshot(conn: &DshConnection, endpoint: &str) -> Result<Value> {
    let snapshot = watch_snapshot(conn, endpoint).await?;
    if endpoint != "connectors/watchServers" || !snapshot.is_null() {
        return Ok(snapshot);
    }
    retry_connector_watch(|| watch_snapshot(conn, endpoint)).await
}

async fn retry_connector_watch<F: Future<Output = Result<Value>>>(
    mut read: impl FnMut() -> F,
) -> Result<Value> {
    for delay in [100, 300, 600] {
        tokio::time::sleep(Duration::from_millis(delay)).await;
        let snapshot = read().await?;
        if !snapshot.is_null() {
            return Ok(snapshot);
        }
    }
    bail!("connectors/watchServers: gateway/invocation-unavailable: enable the official DSH Connectors bundle and refresh")
}

pub(super) async fn watch_snapshot(conn: &DshConnection, endpoint: &str) -> Result<Value> {
    let (tx, mut rx) = conn.open_mux().await?;
    let open = |name: &str| -> Result<String> {
        let stream = Uuid::new_v4().to_string();
        tx.send(json!({"type":"open", "streamId":stream, "endpoint":name, "payload":{"args":{}}}))?;
        Ok(stream)
    };
    let events = open("$events")?;
    let mut watch = None;
    while let Some(frame) = rx.recv().await {
        let is_watch = watch.as_ref() == Some(&frame.stream_id);
        if !is_watch && frame.stream_id != events {
            continue;
        }
        if frame.kind != "item" {
            let error = frame.error.unwrap_or_default();
            let code = error["code"].as_str().unwrap_or("stream ended");
            if is_watch
                && endpoint == "connectors/watchServers"
                && code == "gateway/invocation-unavailable"
                && error["details"]["endpoint"] == endpoint
            {
                return Ok(Value::Null);
            }
            bail!(
                "{endpoint}: {code}: {}",
                error["message"].as_str().unwrap_or("no snapshot")
            );
        }
        let value = frame.value.unwrap_or_default();
        if !is_watch {
            if watch.is_none() {
                ensure!(value["type"] == "ready", "{endpoint}: expected Host ready");
                watch = Some(open(endpoint)?);
            }
            continue;
        }
        // This dedicated mux has no further subscribers. Let the writer drain
        // cancel before dropping the reader (which would abort an idle socket).
        let _ = tx.send(json!({"type":"cancel", "streamId":frame.stream_id}));
        drop(tx);
        while rx.recv().await.is_some() {}
        if endpoint == "workspace/follow" {
            ensure!(value["type"] == "baseline", "{endpoint}: expected baseline");
            return Ok(value["value"].clone());
        }
        if endpoint == "connectors/watchServers" {
            ensure!(
                value["available"] == false
                    || (value["available"] == true
                        && value["revision"].is_string()
                        && value["servers"].is_array()),
                "{endpoint}: invalid snapshot"
            );
        } else {
            ensure!(value.is_array(), "{endpoint}: invalid snapshot");
        }
        return Ok(value);
    }
    bail!("{endpoint}: disconnected before snapshot")
}

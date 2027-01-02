use super::*;
use crate::service::management::{enabled, fields};

#[cfg(test)]
#[path = "mcp_tests.rs"]
mod tests;

impl DshNshService {
    pub(in crate::service::extensions) async fn mcp_action(
        &self,
        action: &str,
        params: &Value,
    ) -> Result<Value> {
        let conn = self.host_connection().await?;
        let result = mcp(&conn, action, params).await;
        let _lease = self.current_connection(&conn).await?;
        result
    }
}

async fn mcp(conn: &DshConnection, action: &str, params: &Value) -> Result<Value> {
    let watch = match action {
        "mcp/list" => Some("connectors/watchServers"),
        "mcp/status" => Some("mcpManager/watch"),
        _ => None,
    };
    if let Some(endpoint) = watch {
        return timeout(REQUEST_LIMIT, first_snapshot(conn, endpoint))
            .await
            .map_err(|_| anyhow!("{endpoint}: timed out waiting for a snapshot"))?;
    }
    let (endpoint, args) = request(action, params)?;
    let value = timeout(Duration::from_secs(30), conn.rpc_call(endpoint, args))
        .await
        .map_err(|_| anyhow!("{endpoint}: timed out waiting for the Host"))??;
    response(action, endpoint, value)
}

fn request(action: &str, p: &Value) -> Result<(&'static str, Value)> {
    let call = match action {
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
        _ => bail!("unsupported management action: {action}"),
    };
    Ok(call)
}

fn response(action: &str, endpoint: &str, value: Value) -> Result<Value> {
    if matches!(action, "mcp/scanImports" | "mcp/importDetected") {
        ensure!(value.is_array(), "{endpoint}: invalid list");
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
    bail!(
        "connectors/watchServers: gateway/invocation-unavailable: enable the official DSH Connectors bundle and refresh"
    )
}

async fn watch_snapshot(conn: &DshConnection, endpoint: &str) -> Result<Value> {
    let optional = endpoint == "connectors/watchServers";
    let Some(value) = remote_stream::watch_snapshot(conn, endpoint, optional).await? else {
        return Ok(Value::Null);
    };
    if optional {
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
    Ok(value)
}

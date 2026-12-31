use super::*;

impl DshNshService {
    pub(super) async fn team_action(&self, action: &str, params: &Value) -> Result<Value> {
        if action == "team/update" {
            let sid = require_str(params, "sessionId")?;
            let session = self.session_summary(&sid)?;
            anyhow::ensure!(
                session.backend == "dsh" && session.parent_session_id.is_none(),
                "team/update requires a root DSH session"
            );
            let enabled = params["enabled"]
                .as_bool()
                .ok_or_else(|| anyhow!("team/update requires enabled"))?;
            let conn = self.host_connection().await?;
            let result = conn
                .rpc_call(
                    "agentTeams/setEnabled",
                    json!({"agentId":sid,"enabled":enabled}),
                )
                .await?;
            anyhow::ensure!(result.is_null(), "invalid agentTeams/setEnabled response");
            let saved = team_default(&conn, Some(enabled)).await.is_ok();
            return Ok(json!({"ok":true,"defaultSaved":saved}));
        }
        let change = params
            .get("enabled")
            .map(|v| v.as_bool().ok_or_else(|| anyhow!("invalid team default")))
            .transpose()?;
        let conn = self.host_connection().await?;
        let enabled = team_default(&conn, change).await?;
        Ok(json!({"enabled":enabled,"defaultSaved":true}))
    }
}

async fn team_default(conn: &DshConnection, change: Option<bool>) -> Result<bool> {
    let settings = conn.rpc_call("settings/describe", json!({})).await?;
    let view = settings["namespaces"]
        .as_array()
        .and_then(|rows| rows.iter().find(|row| row["ns"] == "agent-team"))
        .ok_or_else(|| anyhow!("agent-team settings unavailable"))?;
    let current = view["value"]["defaultEnabled"]
        .as_bool()
        .ok_or_else(|| anyhow!("missing team default"))?;
    let Some(enabled) = change.filter(|enabled| *enabled != current) else {
        return Ok(current);
    };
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
    Ok(enabled)
}

use super::{DshNshService, require_str};
use crate::migrate::{self, MIGRATION_SOURCES};
use anyhow::{Result, bail};
use serde_json::{Value, json};

impl DshNshService {
    pub(super) async fn foreign_action(&self, action: &str, params: Value) -> Result<Value> {
        if action == "foreign/sources" {
            return Ok(json!(MIGRATION_SOURCES));
        }
        let source = require_str(&params, "source")?;
        let root = migrate::source_directory(&source)?;
        match action {
            "foreign/list" => tokio::task::spawn_blocking(move || {
                migrate::foreign_listing(&source, &root)
            }).await?,
            "foreign/import" => {
                if params["confirmed"] != true { bail!("foreign/confirmation-required"); }
                let key = require_str(&params, "key")?;
                let revision = require_str(&params, "revision")?;
                let home = self.dsh_home.clone();
                let lease = self.connection.read().await;
                let Some(conn) = lease.as_ref() else { bail!("runtime/not-connected"); };
                let id = tokio::task::spawn_blocking(move || {
                    migrate::import_foreign(&source, &root, &home, &key, &revision)
                }).await??;
                self.sync_host_sessions(conn).await?;
                if !self.session_summary(&id).is_ok_and(|s| s.backend == "dsh") {
                    bail!("foreign/import-not-visible: refresh the host session list");
                }
                Ok(json!({"sessionId":id}))
            }
            _ => bail!("unknown foreign action: {action}"),
        }
    }
}

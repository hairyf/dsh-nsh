use super::{DshNshService, clipboard_images::open_drop};
use crate::migrate::project_dir;
use anyhow::{Result, anyhow};
use serde_json::Value;
use std::{path::Path, time::UNIX_EPOCH};

impl DshNshService {
    pub(super) async fn recent_sessions(&self, params: Value) -> Result<Value> {
        let since = params["since"]
            .as_u64()
            .ok_or_else(|| anyhow!("usage/invalid-date"))?;
        let conn = {
            let _guard = self.lifecycle.lock().await;
            let status = self.runtime.status();
            let conn = self.host_connection().await?;
            if self.active_gateway.lock().unwrap().is_some()
                || !status.connected
                || status.dsh_pid.is_none()
                || status
                    .dsh_url
                    .as_deref()
                    .map(|url| url.trim_end_matches('/'))
                    != Some(&conn.base_url)
            {
                return Ok(Value::Null);
            }
            conn
        };
        let mut list = conn.list_sessions().await?;
        let root = self.dsh_home.join("sessions");
        Ok(tokio::task::spawn_blocking(move || {
            if let Some(items) = list["items"].as_array_mut() {
                items.retain(|item| !inactive_before(&root, item, since).unwrap_or(false));
            }
            list
        })
        .await?)
    }
}

// updatedAt is the last human prompt. Only skip a cold session if its local log
// also predates the window. Unknown layouts and inaccessible files need events.
fn inactive_before(root: &Path, item: &Value, since: u64) -> Option<bool> {
    if item["running"] != false
        || item["agentAvailable"] != false
        || item["updatedAt"].as_u64()? >= since
        || item["formatStatus"] == "migration-required"
    {
        return Some(false);
    }
    let id = item["sessionId"].as_str()?;
    if id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    let dir = root.join(project_dir(item["cwd"].as_str()?)).join(id);
    let folder = cap_std::fs::Dir::from_std_file(open_drop(&dir)?);
    let mut modified = None;
    for entry in folder.entries().ok()? {
        let entry = entry.ok()?;
        let name = entry.file_name();
        let name = name.to_str()?;
        if !name.starts_with("session.") {
            continue;
        }
        if modified.is_some() || !matches!(name, "session.v4.jsonl.zstd" | "session.v4.jsonl") {
            return None;
        }
        let metadata = entry.metadata().ok()?;
        if !metadata.is_file() || metadata.len() == 0 {
            return None;
        }
        modified = Some(
            metadata
                .modified()
                .ok()?
                .into_std()
                .duration_since(UNIX_EPOCH)
                .ok()?,
        );
    }
    // Allow for coarse filesystem timestamp resolution.
    Some(modified?.as_millis() + 2000 < u128::from(since))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{fs, time::Duration};

    #[test]
    fn skip_only_verified_older_cold_sessions() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let mut item = json!({"sessionId":"s", "cwd":"/project", "updatedAt":1000,
                              "agentAvailable":false, "running":false});
        let dir = root.join("--project--/s");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("session.v4.jsonl.zstd");
        assert_eq!(inactive_before(root, &item, 5000), None);
        fs::write(&path, b"record").unwrap();
        assert_eq!(inactive_before(root, &item, 5000), Some(false));
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(UNIX_EPOCH + Duration::from_secs(1))
            .unwrap();
        assert_eq!(inactive_before(root, &item, 5000), Some(true));
        assert_eq!(inactive_before(root, &item, 2000), Some(false));
        for field in ["running", "agentAvailable"] {
            item[field] = json!(true);
            assert_eq!(inactive_before(root, &item, 5000), Some(false));
            item[field] = json!(false);
        }
        fs::write(dir.join("session.v5.jsonl"), b"new").unwrap();
        assert_eq!(inactive_before(root, &item, 5000), None);
        item["sessionId"] = json!("../s");
        assert_eq!(inactive_before(root, &item, 5000), None);
    }
}

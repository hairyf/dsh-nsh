//! Native-only binary transfers. The selected local path never crosses SSH.
use super::Workspace;
use crate::service::DshNshService;
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::path::Path;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const CHUNK: usize = 384 * 1024;
const MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;

impl Workspace {
    pub(super) async fn transfer(
        &self,
        service: &DshNshService,
        op: &str,
        params: &Value,
    ) -> Result<Value> {
        let id = params["connectionId"].as_str().context("ssh/missing-id")?;
        let remote = params["path"].as_str().context("invalid-path")?;
        let local = Path::new(params["local"].as_str().context("invalid-path")?);
        ensure!(
            local.is_absolute() && local.file_name().is_some(),
            "invalid-path"
        );
        let token = uuid::Uuid::new_v4().to_string();
        let rpc = |mut req: Value| {
            req["token"] = json!(token);
            req["path"] = json!(remote);
            async move { self.call_remote(service, id, "transfer", req).await }
        };
        let result = async {
            let mut offset = 0u64;
            if op == "upload" {
                let meta = tokio::fs::symlink_metadata(local)
                    .await
                    .context("local-read")?;
                ensure!(meta.is_file(), "local-not-file");
                let mut file = tokio::fs::File::open(local).await.context("local-read")?;
                let initial = file.metadata().await?;
                let size = initial.len();
                ensure!(initial.is_file() && size <= MAX_BYTES, "transfer-limit");
                rpc(json!({"action":"upload","size":size})).await?;
                let mut buf = vec![0u8; CHUNK];
                while offset < size {
                    let n = file.read(&mut buf).await.context("local-read")?;
                    ensure!(n > 0 && offset + n as u64 <= size, "transfer-changed");
                    rpc(
                        json!({"action":"write","offset":offset,"data":STANDARD.encode(&buf[..n])}),
                    )
                    .await?;
                    offset += n as u64;
                }
                let latest = file.metadata().await?;
                ensure!(
                    latest.len() == size && latest.modified()? == initial.modified()?,
                    "transfer-changed"
                );
                rpc(json!({"action":"finish","mode":"upload"})).await?;
            } else {
                ensure!(!tokio::fs::try_exists(local).await?, "already-exists");
                let dir = local.parent().context("invalid-path")?;
                let tmp = tempfile::NamedTempFile::new_in(dir).context("local-write")?;
                let (file, path) = tmp.into_parts();
                let mut file = tokio::fs::File::from_std(file);
                let info = rpc(json!({"action":"download"})).await?;
                let size = info["size"].as_u64().context("invalid-size")?;
                ensure!(size <= MAX_BYTES, "transfer-limit");
                while offset < size {
                    let part = rpc(json!({"action":"read","offset":offset,"chunk":CHUNK})).await?;
                    let bytes = STANDARD.decode(part["data"].as_str().context("invalid-data")?)?;
                    ensure!(
                        !bytes.is_empty()
                            && bytes.len() <= CHUNK
                            && offset + bytes.len() as u64 <= size,
                        "transfer-changed"
                    );
                    file.write_all(&bytes).await.context("local-write")?;
                    offset += bytes.len() as u64;
                }
                file.flush().await.context("local-write")?;
                file.sync_all().await.context("local-write")?;
                drop(file);
                rpc(json!({"action":"finish","mode":"download"})).await?;
                path.persist_noclobber(local).context("local-write")?;
            }
            Ok::<_, anyhow::Error>(json!({"bytes":offset}))
        }
        .await;
        if result.is_err() {
            let _ = rpc(json!({"action":"cancel"})).await;
        }
        result
    }
}

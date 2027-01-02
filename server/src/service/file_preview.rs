use super::clipboard_images::{LIMIT, filename, image_type, payload};
use super::{DshNshService, require_str};
use anyhow::{Context, Result, ensure};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use cap_std::fs::Dir;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io::{Cursor, Read};
use std::path::Path;
use tokio::task::spawn_blocking;
use zip::ZipArchive;

mod office;
#[cfg(test)]
mod tests;

pub(super) const TEXT_LIMIT: usize = 256 * 1024;
const ROWS: usize = 200;
const COLUMNS: usize = 50;

impl DshNshService {
    pub(super) async fn workspace_bytes(&self, params: &Value) -> Result<(Vec<u8>, u64)> {
        let path = require_str(params, "path")?;
        let session = params["sessionId"]
            .as_str()
            .and_then(|id| self.session_summary(id).ok());
        let host = session
            .as_ref()
            .and_then(|s| s.workspace_id.as_deref())
            .and_then(|id| {
                self.state
                    .lock()
                    .unwrap()
                    .workspaces
                    .iter()
                    .find(|w| w.id == id)?
                    .exec_host_id
                    .clone()
            });
        if self.active_gateway.lock().unwrap().is_some() || host.is_some() {
            let session = session.context("image/not-hosted")?;
            ensure!(session.backend == "dsh", "image/not-hosted");
            let root = session.cwd.as_deref().context("image/no-workspace")?;
            let conn = self.host_connection().await?;
            return conn
                .workspace_bytes(&session.id, root, host.as_deref(), &path, LIMIT, TEXT_LIMIT)
                .await;
        }
        let root = self.local_cwd(params)?;
        spawn_blocking(move || {
            let root = root.canonicalize()?;
            let file = crate::workspace::resolve_safe_path(&root, &path)?;
            bounded_read(&root, file.strip_prefix(&root)?)
        })
        .await?
    }

    pub(super) async fn open_attachment(&self, params: Value) -> Result<Value> {
        ensure!(params.get("path").is_none(), "preview/invalid-source");
        let original = self.file_preview(params, true).await?;
        super::image_viewer::open_document(original).await
    }

    pub(super) async fn file_preview(&self, params: Value, original: bool) -> Result<Value> {
        let sources = ["attachmentId", "path", "data"];
        ensure!(
            sources
                .iter()
                .filter(|key| params.get(**key).is_some())
                .count()
                == 1,
            "preview/invalid-source"
        );
        if let Some(id) = params.get("attachmentId") {
            let sid = require_str(&params, "sessionId")?;
            ensure!(
                self.session_summary(&sid)?.backend == "dsh",
                "attachment/host-required"
            );
            // Require a visible message from this device, never a digest alone or a stale cached reducer.
            let live = self.session_watch(&sid).context("attachment/not-found")?;
            let file = {
                let view = live.lock().unwrap();
                if let Some(item) = params["queueItemId"].as_str() {
                    view.queued_attachment(item, id.as_str().unwrap_or_default())
                } else {
                    view.reducer
                        .state
                        .items
                        .iter()
                        .flat_map(|item| &item.attachments)
                        .find(|a| id == &a.id && !a.id.is_empty())
                        .cloned()
                }
            }
            .context("attachment/not-found")?;
            if file.width.is_some() && file.height.is_some() {
                let url = self.session_image(params).await?;
                if original {
                    let (_, data) = url.as_str().and_then(|url| url.split_once(";base64,")).context("image/invalid")?;
                    return Ok(json!({"name":filename(&file.name)?, "data":data}));
                }
                return Ok(
                    json!({"name":file.name, "size":file.size_bytes, "mediaType":file.media_type,
                    "kind":"image", "content":url, "truncated":false}),
                );
            }
            // DSH 0.4 session/attachment only reads images. Documents live in the
            // host's versioned attachment store, never on a paired phone.
            ensure!(
                self.active_gateway.lock().unwrap().is_none(),
                "attachment/unavailable"
            );
            let home = self.dsh_home.clone();
            return spawn_blocking(move || {
                let name = filename(&file.name)?;
                ensure!(file.size_bytes <= LIMIT as u64, "attachment/invalid-size");
                let hash = file
                    .id
                    .strip_prefix("sha256:")
                    .filter(|s| {
                        s.len() == 64
                            && s.bytes()
                                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                    })
                    .context("attachment/invalid-id")?;
                let path = Path::new("attachments/v1/files")
                    .join(&hash[..2])
                    .join(hash)
                    .join(name);
                let (bytes, size) = bounded_read(&home, &path).context("attachment/unavailable")?;
                ensure!(
                    file.size_bytes == size
                        && size == bytes.len() as u64
                        && format!("{:x}", Sha256::digest(&bytes)) == hash,
                    "attachment/mismatch"
                );
                response(name, &bytes, original)
            })
            .await?;
        }
        if let Some(path) = params["path"].as_str() {
            let name = path.rsplit(['/', '\\']).next().unwrap_or(path).to_owned();
            let source = !original && params["source"] == true;
            let (bytes, size) = self.workspace_bytes(&params).await?;
            return spawn_blocking(move || {
                if size == bytes.len() as u64 && !source {
                    return response(&name, &bytes, original);
                }
                ensure!(!original, "files/download-too-large");
                // A large workspace file can still have a readable text prefix.
                // A partial binary must never be presented as a complete download.
                let text = match std::str::from_utf8(&bytes) {
                    Ok(text) => text,
                    Err(e) if e.error_len().is_none() => {
                        std::str::from_utf8(&bytes[..e.valid_up_to()])?
                    }
                    Err(_) => anyhow::bail!("preview/too-large"),
                };
                ensure!(
                    !text.contains('\0') && media(&bytes, "").is_none(),
                    "preview/too-large"
                );
                let mut result = render(if source { "source.txt" } else { &name }, text.as_bytes())?;
                result["name"] = json!(name);
                if size > bytes.len() as u64 { result["truncated"] = json!(true); }
                result["size"] = json!(size);
                Ok(result)
            })
            .await?;
        }
        spawn_blocking(move || {
            let name = require_str(&params, "name")?;
            response(filename(&name)?, &payload(&params)?, original)
        })
        .await?
    }
}

fn response(name: &str, bytes: &[u8], original: bool) -> Result<Value> {
    if original {
        return Ok(json!({"name": filename(name)?, "data": STANDARD.encode(bytes)}));
    }
    render(name, bytes)
}

fn bounded_read(root: &Path, path: &Path) -> Result<(Vec<u8>, u64)> {
    let dir = Dir::open_ambient_dir(root, cap_std::ambient_authority())?;
    let meta = dir.metadata(path)?;
    ensure!(meta.is_file(), "preview/not-file");
    let limit = if meta.len() > LIMIT as u64 {
        TEXT_LIMIT
    } else {
        LIMIT
    };
    let mut bytes = Vec::new();
    dir.open(path)?.take(limit as u64).read_to_end(&mut bytes)?;
    ensure!(
        bytes.len() as u64 == meta.len().min(limit as u64),
        "preview/changed"
    );
    Ok((bytes, meta.len()))
}

fn media(bytes: &[u8], ext: &str) -> Option<&'static str> {
    if let Ok(mime) = image_type(bytes) {
        return Some(mime);
    }
    if bytes.starts_with(b"%PDF-") {
        return Some("application/pdf");
    }
    if bytes.get(4..8) == Some(b"ftyp") {
        return match ext {
            "mp4" | "m4v" => Some("video/mp4"),
            "mov" => Some("video/quicktime"),
            "m4a" => Some("audio/mp4"),
            _ => None,
        };
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WAVE") {
        return Some("audio/wav");
    }
    match bytes {
        [b'I', b'D', b'3', ..] | [0xff, 0xfb | 0xf3 | 0xf2, ..] => Some("audio/mpeg"),
        [b'f', b'L', b'a', b'C', ..] => Some("audio/flac"),
        [b'O', b'g', b'g', b'S', ..] => Some(if ext == "ogv" {
            "video/ogg"
        } else {
            "audio/ogg"
        }),
        [0x1a, 0x45, 0xdf, 0xa3, ..] if ext == "webm" => Some("video/webm"),
        _ => None,
    }
}

fn render(name: &str, bytes: &[u8]) -> Result<Value> {
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    let ext = ext.as_str();
    let mut result = json!({"name":name, "size":bytes.len(), "mediaType":"application/octet-stream",
        "kind":"binary", "content":"", "truncated":false});
    if let Some(mime) = media(bytes, ext) {
        result["kind"] = json!(if mime == "application/pdf" {
            "pdf"
        } else {
            mime.split('/').next().unwrap()
        });
        result["mediaType"] = json!(mime);
        result["content"] = json!(format!("data:{mime};base64,{}", STANDARD.encode(bytes)));
    } else if matches!(
        ext,
        "docx"
            | "docm"
            | "pptx"
            | "pptm"
            | "ppsx"
            | "ppsm"
            | "xlsx"
            | "xlsm"
            | "odt"
            | "odp"
            | "ods"
            | "epub"
    ) {
        office::read(ext, bytes, &mut result).context("preview/invalid-document")?;
    } else if bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PK\x05\x06") {
        let archive = ZipArchive::new(Cursor::new(bytes))?;
        result["kind"] = json!("archive");
        result["mediaType"] = json!("application/zip");
        result["archiveEntries"] = json!(archive.file_names().take(ROWS).collect::<Vec<_>>());
        result["truncated"] = json!(archive.len() > ROWS);
    } else if let Ok(text) = std::str::from_utf8(bytes)
        && !text.contains('\0')
    {
        let text = text.trim_start_matches('\u{feff}');
        let cut = text.floor_char_boundary(TEXT_LIMIT);
        result["truncated"] = json!(cut < text.len());
        if matches!(ext, "csv" | "tsv") {
            let mut csv = csv::ReaderBuilder::new()
                .has_headers(false)
                .flexible(true)
                .delimiter(if ext == "tsv" { b'\t' } else { b',' })
                .from_reader(text[..cut].as_bytes());
            let mut rows = Vec::new();
            for row in csv.records() {
                let row = row?;
                if row.len() > COLUMNS || rows.len() == ROWS {
                    result["truncated"] = json!(true)
                }
                if rows.len() == ROWS {
                    break;
                }
                rows.push(
                    row.iter()
                        .take(COLUMNS)
                        .map(str::to_owned)
                        .collect::<Vec<_>>(),
                );
            }
            result["kind"] = json!("table");
            result["mediaType"] = json!(if ext == "tsv" {
                "text/tab-separated-values"
            } else {
                "text/csv"
            });
            result["rows"] = json!(rows);
        } else {
            let markdown = matches!(ext, "md" | "mdx" | "markdown");
            result["kind"] = json!(if markdown { "markdown" } else { "text" });
            result["mediaType"] = json!(if markdown {
                "text/markdown"
            } else {
                "text/plain"
            });
            result["content"] = json!(&text[..cut]);
        }
    }
    Ok(result)
}

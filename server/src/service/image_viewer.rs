//! Local native clipboard namespace only (HTTP/WS deny clipboard/*).
use super::DshNshService;
use anyhow::{Result, ensure};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::{ImageFormat, ImageReader};
use serde::Deserialize;
use serde_json::Value;
use std::{fs, io::{Cursor, Write}, path::{Path, PathBuf}, time::Duration};

const LIMIT: usize = 5 * 1024 * 1024;
static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(8);

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Payload {
    media_type: String,
    data: String,
}

fn verified(params: Value) -> Result<(Vec<u8>, &'static str)> {
    let payload: Payload = serde_json::from_value(params)?;
    ensure!(payload.data.len() <= LIMIT.div_ceil(3) * 4, "image/too-large");
    let bytes = STANDARD.decode(payload.data)?;
    ensure!(bytes.len() <= LIMIT, "image/too-large");
    let format = image::guess_format(&bytes)?;
    let (mime, extension) = match format {
        ImageFormat::Png => ("image/png", "png"),
        ImageFormat::Jpeg => ("image/jpeg", "jpg"),
        ImageFormat::Gif => ("image/gif", "gif"),
        ImageFormat::WebP => ("image/webp", "webp"),
        _ => anyhow::bail!("image/unsupported"),
    };
    ensure!(payload.media_type == mime, "image/mismatch");
    // A signature alone is not enough. Missing codecs fail closed too.
    let mut reader = ImageReader::with_format(Cursor::new(&bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    reader.decode()?;
    Ok((bytes, extension))
}

struct Export(PathBuf);
impl Export {
    // Never recurse into the directory or remove other files. Disarm the
    // guard once the original is gone, even if the directory is nonempty.
    fn cleanup(&mut self) -> bool {
        if self.0.as_os_str().is_empty() { return true; }
        if let Err(err) = fs::remove_file(&self.0) {
            if err.kind() != std::io::ErrorKind::NotFound { return false; }
        }
        if let Some(dir) = self.0.parent() { let _ = fs::remove_dir(dir); }
        self.0.clear();
        true
    }

    fn create(root: &Path, params: Value) -> Result<Self> {
        let (bytes, extension) = verified(params)?;
        Self::write(root, extension, &bytes)
    }

    fn write(root: &Path, extension: &str, bytes: &[u8]) -> Result<Self> {
        ensure!(root.is_absolute(), "image/temp");
        let dir = root.join(format!("dsh-image-{}", uuid::Uuid::new_v4()));
        #[cfg_attr(not(unix), allow(unused_mut))]
        let mut builder = fs::DirBuilder::new();
        let mut options = fs::OpenOptions::new();
        #[cfg(unix)] {
            use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
            builder.mode(0o700);
            options.mode(0o600);
        }
        builder.create(&dir)?;
        let path = dir.join(format!("original.{extension}"));
        let mut file = options.write(true).create_new(true).open(&path).inspect_err(|_| {
            let _ = fs::remove_dir(&dir);
        })?;
        let export = Self(path);
        let result = file.write_all(bytes);
        drop(file);
        result?;
        Ok(export)
    }
}

impl Drop for Export {
    fn drop(&mut self) { self.cleanup(); }
}

#[cfg(windows)]
pub(super) fn launch(path: &Path) -> Result<()> {
    use std::{os::windows::ffi::OsStrExt, ptr};
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(window: *mut std::ffi::c_void, verb: *const u16, file: *const u16,
            args: *const u16, directory: *const u16, show: i32) -> isize;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let verb: Vec<u16> = "open\0".encode_utf16().collect();
    // SAFETY: both UTF-16 buffers are NUL terminated and borrowed for the call.
    let status = unsafe { ShellExecuteW(ptr::null_mut(), verb.as_ptr(), wide.as_ptr(), ptr::null(), ptr::null(), 1) };
    ensure!(status > 32, "image/open-failed");
    Ok(())
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
pub(super) fn launch(path: &Path) -> Result<()> {
    use std::process::{Command, Stdio};
    let program = if cfg!(target_os = "macos") { "/usr/bin/open" } else { "/usr/bin/xdg-open" };
    let mut child = Command::new(program).arg(path).stdin(Stdio::null()).stdout(Stdio::null())
        .stderr(Stdio::null()).spawn()?;
    // Some desktop launchers wait for the viewer itself. Reap those off the UI thread.
    for _ in 0..10 {
        if let Some(status) = child.try_wait()? {
            ensure!(status.success(), "image/open-failed");
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    std::thread::spawn(move || { let _ = child.wait(); });
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
pub(super) fn launch(_: &Path) -> Result<()> { anyhow::bail!("image/unsupported-platform") }

impl DshNshService {
    pub(super) async fn image_viewer_action(&self, action: &str, params: Value) -> Result<Value> {
        ensure!(action == "clipboard/viewImage", "image/unsupported");
        temporary_viewer(move || {
            let export = Export::create(&std::env::temp_dir(), params)?;
            launch(&export.0)?;
            Ok(export)
        }).await
    }
}

pub(super) async fn open_document(params: Value) -> Result<Value> {
    temporary_viewer(move || {
        let name = super::require_str(&params, "name")?;
        let extension = Path::new(&name).extension().and_then(|s| s.to_str())
            .filter(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric()))
            .ok_or_else(|| anyhow::anyhow!("files/open-unsupported"))?;
        let bytes = super::clipboard_images::payload(&params)?;
        let export = Export::write(&std::env::temp_dir(), extension, &bytes)?;
        super::local_files::external_document(&export.0)?;
        Ok(export)
    }).await
}

async fn temporary_viewer(open: impl FnOnce() -> Result<Export> + Send + 'static) -> Result<Value> {
        let slot = SLOTS.try_acquire()?;
        let mut export = tokio::task::spawn_blocking(open).await??;
        // Launch success does not mean the viewer has finished reading yet.
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(120)).await;
            for _ in 0..12 {
                if export.cleanup() { break; }
                tokio::time::sleep(Duration::from_secs(10)).await;
            }
            drop(export);
            drop(slot);
        });
        Ok(Value::Bool(true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn png() -> Vec<u8> {
        let mut output = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 3).write_to(&mut output, ImageFormat::Png).unwrap();
        output.into_inner()
    }

    #[test]
    fn decodes_all_advertised_formats_without_launching() {
        for (format, mime, ext) in [
            (ImageFormat::Png, "image/png", "png"),
            (ImageFormat::Jpeg, "image/jpeg", "jpg"),
            (ImageFormat::Gif, "image/gif", "gif"),
            (ImageFormat::WebP, "image/webp", "webp"),
        ] {
            let mut output = Cursor::new(Vec::new());
            image::DynamicImage::new_rgb8(3, 2).write_to(&mut output, format).unwrap();
            let bytes = output.into_inner();
            let input = json!({"mediaType":mime,"data":STANDARD.encode(&bytes)});
            assert_eq!(verified(input).unwrap(), (bytes, ext));
        }
    }

    #[test]
    fn rejects_paths_mismatches_corruption_and_oversized_input() {
        let data = STANDARD.encode(png());
        for params in [
            json!({"path":"x.png", "mediaType":"image/png", "data":data}),
            json!({"mediaType":"image/jpeg", "data":data}),
            json!({"mediaType":"image/png", "data":"not base64"}),
            json!({"mediaType":"image/png", "data":STANDARD.encode(&png()[..12])}),
            json!({"mediaType":"image/png", "data":"A".repeat(LIMIT.div_ceil(3) * 4 + 4)}),
        ] { assert!(verified(params).is_err()); }
    }

    #[test]
    fn retains_original_until_guard_drops_without_launching() {
        let root = tempfile::tempdir().unwrap();
        let bytes = png();
        let export = Export::create(root.path(), json!({"mediaType":"image/png", "data":STANDARD.encode(&bytes)})).unwrap();
        assert_eq!(fs::read(&export.0).unwrap(), bytes);
        assert!(export.0.ends_with("original.png"));
        #[cfg(unix)] {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&export.0).unwrap().permissions().mode() & 0o077, 0);
        }
        drop(export);
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
    }
}

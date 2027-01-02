//! The terminal host only delivers bracketed *text*. A local paste shortcut
//! may request the system bitmap, but only Send may stage it on a DSH session.
use super::{DshNshService, require_str};
use anyhow::{Result, anyhow, bail, ensure};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

pub(super) const LIMIT: usize = 5 * 1024 * 1024;

// The terminal already decoded one explicit drop. Never interpret shell text,
// URLs or workspace-relative paths here. A failed read falls back to text.
pub(super) async fn dropped_image(params: Value) -> Result<Value> {
    Ok(tokio::task::spawn_blocking(move || {
        params["path"].as_str().and_then(read_drop).unwrap_or(Value::Null)
    }).await?)
}

fn read_drop(raw: &str) -> Option<Value> {
    use std::{io::Read, path::PathBuf};
    if raw.len() > 4096 || raw.chars().any(char::is_control) { return None; }
    let path = if let Some(rest) = raw.strip_prefix("~/") {
        if rest.starts_with(['/', '\\']) || rest.contains(':') { return None; }
        dirs::home_dir()?.join(rest)
    } else {
        PathBuf::from(raw)
    };
    let text = path.to_str()?;
    if !path.is_absolute() || text.starts_with("//") || text.len() > 4096
        || text.split(['/', '\\']).any(|part| matches!(part, "." | ".."))
        || text.ends_with(['/', '\\']) { return None; }
    let name = filename(path.file_name()?.to_str()?).ok()?;
    let mime = match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return None,
    };
    let file = open_drop(&path)?;
    let info = file.metadata().ok()?;
    if !info.is_file() || !(1..=LIMIT as u64).contains(&info.len()) { return None; }
    let mut bytes = Vec::with_capacity(info.len() as usize);
    file.take(info.len() + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 != info.len() || image_type(&bytes).ok()? != mime { return None; }
    Some(json!({"name":name,"mediaType":mime,"size":bytes.len(),"data":STANDARD.encode(bytes)}))
}

// UNC syntax is not the only way to reach a remote volume. Check the
// descriptor before descending into a mount or reading any of its contents.
#[cfg(unix)]
fn local_volume(file: &std::fs::File) -> bool {
    #[cfg(any(target_os = "linux", target_os = "android", target_os = "macos"))]
    {
        use std::{mem::MaybeUninit, os::fd::AsRawFd};
        let mut info = MaybeUninit::<libc::statfs>::uninit();
        // SAFETY: fstatfs initializes the entire result on success.
        if unsafe { libc::fstatfs(file.as_raw_fd(), info.as_mut_ptr()) } != 0 { return false; }
        let info = unsafe { info.assume_init() };
        #[cfg(target_os = "macos")]
        return info.f_flags & libc::MNT_LOCAL as u32 != 0;
        // Fail closed on unknown volumes (including network and FUSE).
        // ext*, XFS, btrfs, tmpfs, overlay, F2FS, ZFS, FAT, exFAT, NTFS,
        // squashfs, ISO, UDF, HFS+, JFS, ReiserFS, ramfs and EROFS.
        #[cfg(any(target_os = "linux", target_os = "android"))]
        return matches!(info.f_type as u32, 0xef53 | 0x58465342 | 0x9123683e | 0x01021994
            | 0x794c7630 | 0xf2f52010 | 0x2fc12fc1 | 0x4d44 | 0x2011bab0 | 0x5346544e
            | 0x73717368 | 0x9660 | 0x15013346 | 0x482b | 0x3153464a | 0x52654973
            | 0x858458f6 | 0xe0f5e1e2);
    }
    #[cfg(not(any(target_os = "linux", target_os = "android", target_os = "macos")))]
    { let _ = file; false }
}

#[cfg(unix)]
pub(super) fn open_drop(path: &std::path::Path) -> Option<std::fs::File> {
    use std::{ffi::CString, fs::File, os::{fd::{AsRawFd, FromRawFd}, unix::ffi::OsStrExt}};
    // Anchor every lookup to the preceding directory descriptor, so even a
    // concurrent rename cannot substitute a symlink in an ancestor.
    let mut file = File::open("/").ok()?;
    let mut parts = path.strip_prefix("/").ok()?.iter().peekable();
    while let Some(part) = parts.next() {
        let name = CString::new(part.as_bytes()).ok()?;
        let mut flags = libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC | libc::O_NOCTTY;
        if parts.peek().is_some() { flags |= libc::O_DIRECTORY; }
        // SAFETY: the parent and nul-terminated name live through openat;
        // ownership of each successful descriptor transfers to File once.
        let fd = unsafe { libc::openat(file.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 { return None; }
        file = unsafe { File::from_raw_fd(fd) };
        if !local_volume(&file) { return None; }
    }
    Some(file)
}

#[cfg(windows)]
pub(super) fn valid_windows_name(name: &str) -> bool {
    let base = name.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
    !name.contains(':') && !name.ends_with(['.', ' '])
        && !matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        && !base.strip_prefix("COM").or_else(|| base.strip_prefix("LPT"))
            .is_some_and(|s| s.chars().count() == 1 && "0123456789¹²³".contains(s))
}

#[cfg(windows)]
pub(super) fn open_drop(path: &std::path::Path) -> Option<std::fs::File> {
    use std::{fs, os::windows::fs::{MetadataExt, OpenOptionsExt}, path::{Component, Prefix}};
    use windows_sys::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, GetDriveTypeW};
    let mut parts = path.components();
    let Component::Prefix(prefix) = parts.next()? else { return None };
    let Prefix::Disk(drive) = prefix.kind() else { return None };
    let root = [drive as u16, 58, 92, 0];
    // SAFETY: NUL-terminated drive root. Only removable, fixed, CD and RAM
    // drives qualify; mapped network drives, UNC and device paths do not.
    if !matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 5 | 6) { return None; }
    for part in parts {
        let Component::Normal(name) = part else { continue };
        if !valid_windows_name(name.to_str()?) { return None; }
    }
    let mut current = std::path::PathBuf::new();
    for part in path.components() {
        current.push(part);
        if matches!(part, Component::Normal(_)) &&
            fs::symlink_metadata(&current).ok()?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 { return None; }
    }
    let file = fs::OpenOptions::new().read(true).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS).open(path).ok()?;
    (file.metadata().ok()?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0).then_some(file)
}

#[cfg(not(any(windows, unix)))]
pub(super) fn open_drop(_: &std::path::Path) -> Option<std::fs::File> { None }

// Windows may supply CF_DIB instead of PNG. Convert only the bytes delivered
// with the paste event, never re-read the system clipboard after the gesture.
pub(super) fn convert_bitmap(params: &Value) -> Result<Value> {
    use image::{ImageFormat, ImageReader};
    use std::io::Cursor;
    let data = require_str(params, "data")?;
    ensure!(data.len() <= (16_usize * 1024 * 1024).div_ceil(3) * 4, "image/too-large");
    let bytes = STANDARD.decode(data)?;
    let mut reader = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Bmp);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    limits.max_alloc = Some(48 * 1024 * 1024);
    reader.limits(limits);
    let bitmap = reader.decode()?;
    let mut png = Cursor::new(Vec::new());
    bitmap.write_to(&mut png, ImageFormat::Png)?;
    let bytes = png.into_inner();
    ensure!(bytes.len() <= LIMIT, "image/too-large");
    Ok(json!({"size":bytes.len(),"mediaType":"image/png","data":STANDARD.encode(bytes),"name":"image.png"}))
}

pub(super) fn image_url(bytes: &[u8]) -> Result<Value> {
    let mime = image_type(bytes)?;
    Ok(json!(format!("data:{mime};base64,{}", STANDARD.encode(bytes))))
}

pub(super) fn image_type(bytes: &[u8]) -> Result<&'static str> {
    ensure!(bytes.len() <= LIMIT, "image/too-large");
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Ok("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Ok("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP".as_slice()) {
        Ok("image/webp")
    } else {
        bail!("image/unsupported")
    }
}

pub(super) fn payload(params: &Value) -> Result<Vec<u8>> {
    let data = params["data"].as_str().ok_or_else(|| anyhow!("image/invalid"))?;
    ensure!(data.len() <= LIMIT.div_ceil(3) * 4, "image/too-large");
    let bytes = STANDARD.decode(data).map_err(|_| anyhow!("image/invalid"))?;
    ensure!((1..=LIMIT).contains(&bytes.len()), "attachment/invalid-size");
    Ok(bytes)
}

pub(super) fn filename(name: &str) -> Result<&str> {
    ensure!(!matches!(name.trim(), "" | "." | "..") && name.len() <= 255
        && !name.contains(['/', '\\', ':']) && !name.chars().any(char::is_control), "attachment/invalid-name");
    Ok(name)
}

fn decode(params: &Value) -> Result<(Vec<u8>, &'static str)> {
    let bytes = payload(params)?;
    let media_type = image_type(&bytes)?;
    ensure!(params["mediaType"] == media_type, "image/unsupported");
    Ok((bytes, media_type))
}

// uploadFileBinary returns HTTP 200 even for an application-level refusal.
// A staged *image* uses the same prompt receipt part as an uploaded file.
fn receipt(reply: &Value) -> Result<Value> {
    ensure!(reply["ok"] == true, "image/rejected");
    let value = &reply["value"];
    let image = &value["image"];
    let id = require_str(value, "receiptId")?;
    ensure!(image["attachmentId"].as_str().is_some_and(|s| !s.is_empty())
        && matches!(image["mediaType"].as_str(), Some("image/png" | "image/jpeg" | "image/gif" | "image/webp"))
        && ["width", "height", "bytes"].iter().all(|&key| image[key].as_u64().is_some_and(|n| n > 0)),
        "image/invalid-receipt");
    Ok(json!({"type":"file", "receiptId": id}))
}

impl DshNshService {
    pub(super) async fn upload_prompt_image(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        ensure!(self.session_summary(&sid)?.backend == "dsh", "image/host-required");
        let (bytes, mime) = decode(&params)?;
        self.apply_owed_setup(&sid).await?;
        let conn = self.host_connection().await?;
        let fallback = format!("clipboard.{}", &mime[6..]);
        let name = filename(params["name"].as_str().unwrap_or(&fallback))?;
        let reply = conn.upload_file_binary(&sid, name, Some(mime), bytes).await
            .map_err(|_| anyhow!("image/upload-failed"))?;
        receipt(&reply)
    }

    pub(super) async fn upload_document(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        ensure!(self.session_summary(&sid)?.backend == "dsh", "attachment/host-required");
        let name = require_str(&params, "name")?;
        let name = filename(&name)?;
        let bytes = payload(&params)?;
        let size = bytes.len();
        self.apply_owed_setup(&sid).await?;
        let conn = self.host_connection().await?;
        let reply = conn.upload_file_binary(&sid, name, None, bytes).await
            .map_err(|_| anyhow!("attachment/upload-failed"))?;
        let value = &reply["value"];
        let file = &value["file"];
        ensure!(reply["ok"] == true && file["bytes"] == size && file["name"] == name,
            "attachment/invalid-receipt");
        require_str(file, "attachmentId")?;
        Ok(json!({"type":"file", "receiptId":require_str(value, "receiptId")?}))
    }

    pub(super) async fn session_image(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let id = require_str(&params, "attachmentId")?;
        ensure!(self.session_summary(&sid)?.backend == "dsh", "image/host-required");
        // A send may expose its new user row before the next sessions/get.
        // Prefer the live projection, never a caller-supplied URL or path.
        let live = self.session_watch(&sid);
        let find = |r: &crate::transcript::TranscriptReducer| {
            r.state.items.iter().flat_map(|m| &m.attachments)
                .find(|a| a.id == id && a.width.is_some() && a.height.is_some()).cloned()
        };
        let a = match (live, params["queueItemId"].as_str()) {
            (Some(view), Some(item)) => view
                .lock()
                .unwrap()
                .queued_attachment(item, &id)
                .filter(|a| a.width.is_some() && a.height.is_some()),
            (Some(view), None) => find(&view.lock().unwrap().reducer),
            (None, None) => self.reducers.lock().unwrap().get(&sid).and_then(find),
            (None, Some(_)) => None,
        }.ok_or_else(|| anyhow!("image/not-found"))?;
        ensure!(a.size_bytes > 0 && a.size_bytes <= LIMIT as u64, "image/invalid-size");
        let mut reference = json!({"attachmentId":id,"mediaType":a.media_type,"bytes":a.size_bytes,
            "width":a.width,"height":a.height});
        if !a.name.is_empty() { reference["name"] = json!(a.name); }
        if let Some((width, height)) = a.original_dimensions {
            reference["originalDimensions"] = json!({"width":width,"height":height});
        }
        let conn = self.host_connection().await?;
        let request = json!({"request":{"sessionId":sid,"attachment":reference}});
        let reply = tokio::time::timeout(std::time::Duration::from_secs(15),
            conn.rpc_call("session/attachment", request)).await??;
        let returned = &reply["attachment"];
        ensure!(returned["attachmentId"] == id && returned["mediaType"] == a.media_type
            && returned["bytes"] == a.size_bytes, "image/mismatch");
        let bytes = payload(&reply)?;
        ensure!(bytes.len() as u64 == a.size_bytes && image_type(&bytes)? == a.media_type, "image/mismatch");
        Ok(Value::String(format!("data:{};base64,{}", a.media_type, reply["data"].as_str().unwrap())))
    }
}

fn ssh_terminal() -> bool {
    ["SSH_TTY", "SSH_CLIENT", "SSH_CONNECTION"]
        .iter()
        .any(|key| std::env::var_os(key).is_some())
}

// NSH's OSC 52 transport cannot tell whether a terminal accepted the copy.
// Local Windows terminals can use the same Unicode clipboard as their host
// directly. Always leave remote terminals to NSH, including over SSH.
pub(super) fn write_text(_params: &Value) -> Result<Value> {
    #[cfg(windows)]
    if !ssh_terminal() {
        let text = _params["text"]
            .as_str()
            .ok_or_else(|| anyhow!("clipboard/invalid-text"))?;
        ensure!(text.len() <= LIMIT, "clipboard/too-large");
        return Ok(Value::Bool(
            clipboard_win::set_clipboard_string(text).is_ok(),
        ));
    }
    Ok(Value::Bool(false))
}

pub(super) async fn paste() -> Result<Value> {
    #[cfg(windows)]
    if !ssh_terminal() {
        use clipboard_win::{formats, is_format_avail};
        if is_format_avail(formats::CF_UNICODETEXT) {
            let text = clipboard_win::get_clipboard_string()
                .map_err(|_| anyhow!("clipboard/read-failed"))?;
            ensure!(text.len() <= LIMIT, "clipboard/too-large");
            return Ok(json!({"text": text}));
        }
        if !is_format_avail(formats::CF_DIB) && !is_format_avail(formats::CF_DIBV5) {
            return Ok(json!({"text": ""}));
        }
    }
    read_local().await
}

pub(super) async fn read_local() -> Result<Value> {
    if ssh_terminal() {
        return Ok(Value::Null);
    }
    match platform::read().await? {
        Some(bytes) => Ok(json!({"mediaType": image_type(&bytes)?, "size": bytes.len(), "data": STANDARD.encode(bytes)})),
        None => Ok(Value::Null),
    }
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
mod platform {
    use super::*;
    use std::{process::Stdio, time::Duration};
    use tokio::{io::AsyncReadExt, process::Command, time::timeout};

    // Fixed OS helpers only; no clipboard data in command lines, logs or files.
    async fn capture(mut cmd: Command) -> Result<Option<Vec<u8>>> {
        let Ok(mut child) = cmd.stdin(Stdio::null()).stderr(Stdio::null()).stdout(Stdio::piped())
            .kill_on_drop(true).spawn() else { return Ok(None) };
        let mut bytes = Vec::new();
        let out = child.stdout.take().ok_or_else(|| anyhow!("image/clipboard-failed"))?;
        let status = timeout(Duration::from_secs(4), async {
            out.take(LIMIT as u64 + 1).read_to_end(&mut bytes).await?;
            ensure!(bytes.len() <= LIMIT, "image/too-large");
            Ok::<_, anyhow::Error>(child.wait().await?)
        }).await.map_err(|_| anyhow!("image/clipboard-timeout"))??;
        ensure!(status.code() != Some(42), "image/too-large");
        Ok((status.success() && !bytes.is_empty()).then_some(bytes))
    }

    #[cfg(windows)]
    pub(super) async fn read() -> Result<Option<Vec<u8>>> {
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        let root = std::env::var_os("SystemRoot").ok_or_else(|| anyhow!("image/clipboard-failed"))?;
        let mut cmd = Command::new(std::path::PathBuf::from(root).join("System32/WindowsPowerShell/v1.0/powershell.exe"));
        cmd.creation_flags(CREATE_NO_WINDOW).args(["-NoProfile", "-NonInteractive", "-STA", "-Command", r#"
            $ErrorActionPreference='Stop'
            Add-Type -AssemblyName System.Windows.Forms
            if (![Windows.Forms.Clipboard]::ContainsImage()) {exit 0}
            $img=[Windows.Forms.Clipboard]::GetImage()
            if ($null -eq $img) {exit 1}
            if ([long]$img.Width * $img.Height -gt 40000000) {exit 42}
            $ms=New-Object IO.MemoryStream
            $img.Save($ms,[Drawing.Imaging.ImageFormat]::Png)
            $ms.WriteTo([Console]::OpenStandardOutput())
        "#]);
        capture(cmd).await
    }

    #[cfg(target_os = "macos")]
    pub(super) async fn read() -> Result<Option<Vec<u8>>> {
        let mut cmd = Command::new("/usr/bin/osascript");
        cmd.args(["-l", "JavaScript", "-e", r#"
            ObjC.import('AppKit');
            const board = $.NSPasteboard.generalPasteboard;
            let data = board.dataForType('public.png');
            if (data.isNil()) {
              const tiff = board.dataForType('public.tiff');
              if (!tiff.isNil()) data = $.NSBitmapImageRep.imageRepWithData(tiff).representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
            }
            if (!data.isNil()) $.NSFileHandle.fileHandleWithStandardOutput.writeData(data);
        "#]);
        capture(cmd).await
    }

    #[cfg(target_os = "linux")]
    pub(super) async fn read() -> Result<Option<Vec<u8>>> {
        for (display, tool, list) in [("WAYLAND_DISPLAY", "wl-paste", &["--list-types"][..]),
                                      ("DISPLAY", "xclip", &["-selection", "clipboard", "-out", "-target", "TARGETS"][..])] {
            if std::env::var_os(display).is_none() { continue; }
            let Ok(path) = which::which(tool) else { continue };
            let mut formats = Command::new(&path);
            formats.args(list);
            let Some(bytes) = capture(formats).await? else { continue };
            let targets = String::from_utf8_lossy(&bytes);
            let Some(mime) = ["image/png", "image/jpeg", "image/webp", "image/gif"].into_iter()
                .find(|&m| targets.lines().any(|t| t == m)) else { return Ok(None) };
            let mut cmd = Command::new(&path);
            if tool == "wl-paste" { cmd.args(["--no-newline", "--type", mime]); }
            else { cmd.args(["-selection", "clipboard", "-out", "-target", mime]); }
            return capture(cmd).await;
        }
        Ok(None)
    }
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
mod platform {
    pub(super) async fn read() -> anyhow::Result<Option<Vec<u8>>> { Ok(None) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn explicit_drop_is_bounded_and_must_match_its_extension() {
        use std::fs;
        let temp = tempfile::tempdir().unwrap();
        #[cfg(unix)] let dir = temp.path().canonicalize().unwrap();
        #[cfg(windows)] let dir = temp.path();
        let path = dir.join("a photo.PNG");
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(1, 1).write_to(&mut png, image::ImageFormat::Png).unwrap();
        let bytes = png.into_inner();
        fs::write(&path, &bytes).unwrap();
        let draft = dropped_image(json!({"path":path})).await.unwrap();
        assert_eq!(draft, json!({"name":"a photo.PNG","mediaType":"image/png","size":bytes.len(),"data":STANDARD.encode(&bytes)}));
        for name in ["wrong.jpg", "file.txt"] {
            let other = dir.join(name);
            fs::write(&other, &bytes).unwrap();
            assert!(read_drop(other.to_str().unwrap()).is_none());
        }
        let folder = dir.join("directory.png");
        fs::create_dir(&folder).unwrap();
        assert!(read_drop(folder.to_str().unwrap()).is_none());
        #[cfg(unix)] {
            let link = dir.join("link.png");
            std::os::unix::fs::symlink(&path, &link).unwrap();
            assert!(read_drop(link.to_str().unwrap()).is_none());
            let parent = dir.join("parent");
            std::os::unix::fs::symlink(&dir, &parent).unwrap();
            assert!(read_drop(parent.join("a photo.PNG").to_str().unwrap()).is_none());
        }
        fs::OpenOptions::new().write(true).open(&path).unwrap().set_len(LIMIT as u64 + 1).unwrap();
        assert!(read_drop(path.to_str().unwrap()).is_none());
        for bad in ["a.png", "~/../a.png", "//share/a.png", r"\\host\a.png", r"\\.\NUL.png", "file:///a.png", "a\nb.png"] {
            assert!(read_drop(bad).is_none());
        }
    }

    #[test]
    fn bitmap_paste_converts_bmp_without_opening_the_clipboard() {
        let mut bmp = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(12, 8).write_to(&mut bmp, image::ImageFormat::Bmp).unwrap();
        let converted = convert_bitmap(&json!({"data":STANDARD.encode(bmp.into_inner())})).unwrap();
        let (bytes, mime) = decode(&converted).unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(converted["size"], bytes.len());
        assert!(convert_bitmap(&json!({"data":"YWJj"})).is_err());
    }

    #[test]
    fn rejects_invalid_or_mismatched_images_before_upload() {
        let data = STANDARD.encode(b"\x89PNG\r\n\x1a\n");
        assert_eq!(decode(&json!({"mediaType":"image/png","data":data})).unwrap().1, "image/png");
        assert!(decode(&json!({"mediaType":"image/jpeg","data":data})).is_err());
        assert!(decode(&json!({"mediaType":"image/png","data":"???"})).is_err());
        assert!(image_type(b"<svg/>").is_err());
        assert!(image_type(&vec![0; LIMIT + 1]).is_err());
    }

    #[test]
    fn only_confirmed_image_receipts_become_file_parts() {
        let mut reply = json!({"ok":true,"value":{"receiptId":"r","image":{
            "attachmentId":"a","mediaType":"image/png","bytes":67,"width":1,"height":1}}});
        assert_eq!(receipt(&reply).unwrap(), json!({"type":"file","receiptId":"r"}));
        reply["ok"] = json!(false);
        assert!(receipt(&reply).is_err());
        assert!(receipt(&json!({"ok":true,"value":{"receiptId":"r","file":{}}})).is_err());
    }
}

//! Read DSH session headers on demand. Only the selected generation and the
//! immutable attachment objects referenced by it may enter the new home.
use crate::migrate::{project_dir, raw_frame};
use crate::service::clipboard_images::open_drop;
use anyhow::{Context, Result, ensure};
use ruzstd::decoding::StreamingDecoder;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{self, Read, Seek, Write},
    path::{Component, Path, PathBuf},
};

const LOG: &str = "session.v4.jsonl";
const ZSTD: &str = "session.v4.jsonl.zstd";
const PREVIEW: usize = 64 * 1024;
const LIMIT: usize = 128 * 1024 * 1024;
const INVALID: &str = "workspace-import/invalid";
const CHANGED: &str = "workspace-import/changed";
const ATTACHMENT: &str = "workspace-import/attachment";

#[derive(Clone, Debug)]
pub(super) struct Log {
    pub id: String,
    pub cwd: String,
    pub parent: Option<String>,
    pub revision: String,
    file: PathBuf,
}

// Reuse native file-drop checks for symlinks, junctions and non-local volumes.
pub(super) fn open(path: &Path) -> Result<File> {
    #[cfg(windows)]
    let path = path
        .to_str()
        .and_then(|s| s.strip_prefix(r"\\?\"))
        .map_or(path, Path::new);
    ensure!(
        !path.components().any(|p| p == Component::ParentDir),
        INVALID
    );
    open_drop(path).context(INVALID)
}

fn directory(parent: &Path, name: &str) -> Result<PathBuf> {
    ensure!(
        !matches!(name, "" | "." | "..") && !name.contains(['/', '\\', ':']),
        INVALID
    );
    let path = parent.join(name);
    match fs::create_dir(&path) {
        Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e.into()),
        _ => {}
    }
    ensure!(open(&path)?.metadata()?.is_dir(), INVALID);
    Ok(path)
}

// DSH encodes session ids one UTF-16 unit at a time. Only an exact match to
// the existing directory is accepted; no path comes from a log field.
fn segment(id: &str) -> String {
    let mut name = String::new();
    for unit in id.encode_utf16() {
        let ch = char::from_u32(unit.into()).unwrap_or('\u{fffd}');
        if ch.is_ascii_alphanumeric() || "._-".contains(ch) {
            name.push(ch);
        } else {
            name.push_str(&format!("~{unit:04X}"));
        }
    }
    name
}

// DSH stores the header in its own frame and appends event frames. A preview
// may end in the middle of a later frame; a full import must decode every byte.
fn decode(mut bytes: &[u8], preview: bool) -> Result<Vec<u8>> {
    let limit = if preview { PREVIEW } else { LIMIT };
    let mut out = Vec::new();
    while !bytes.is_empty() && out.len() < limit {
        let before = out.len();
        {
            // Non-single-segment frames advertise the window separately
            // (RFC 8878, section 3.1.1.1.2). Bound it before allocating.
            if bytes.len() > 5 && bytes[4] & 0x20 == 0 {
                ensure!(bytes[5] >> 3 <= 16, INVALID);
            }
            let mut frame = StreamingDecoder::new(&mut bytes)?;
            ensure!(frame.decoder.content_size() <= LIMIT as u64, INVALID);
            (&mut frame)
                .take((limit + 1 - before) as u64)
                .read_to_end(&mut out)?;
            if !preview && let Some(checksum) = frame.decoder.get_checksum_from_data() {
                ensure!(
                    Some(checksum) == frame.decoder.get_calculated_checksum(),
                    INVALID
                );
            }
            if before == 0 {
                ensure!(
                    out.ends_with(b"\n") && out.iter().filter(|&&b| b == b'\n').count() == 1,
                    INVALID
                );
            }
        }
        if preview {
            break;
        }
    }
    ensure!(preview || (bytes.is_empty() && out.len() <= limit), INVALID);
    Ok(out)
}

fn revision(info: &fs::Metadata, bytes: &[u8]) -> Result<String> {
    let stamp = info
        .modified()?
        .duration_since(std::time::UNIX_EPOCH)?
        .as_nanos();
    let digest = Sha256::digest(&bytes[..PREVIEW.min(bytes.len())]);
    Ok(format!("{}-{stamp}-{digest:x}", info.len()))
}

fn inspect(file: PathBuf) -> Result<Log> {
    let reader = open(&file)?;
    let info = reader.metadata()?;
    ensure!(info.is_file() && info.len() <= LIMIT as u64, INVALID);
    let mut bytes = Vec::new();
    reader.take(PREVIEW as u64).read_to_end(&mut bytes)?;
    let revision = revision(&info, &bytes)?;
    if file.ends_with(ZSTD) {
        bytes = decode(&bytes, true)?;
    }
    let mut lines = bytes.split(|&b| b == b'\n');
    let header: Value = serde_json::from_slice(lines.next().context(INVALID)?)?;
    let id = header["id"].as_str().context(INVALID)?;
    let cwd = header["cwd"].as_str().context(INVALID)?;
    ensure!(
        header["type"] == "session"
            && header["version"] == 4
            && header["isSeeded"].is_boolean()
            && ["createdAt", "delegationDepth"]
                .iter()
                .all(|key| header[*key]
                    .as_u64()
                    .is_some_and(|n| n <= 9_007_199_254_740_991))
            && ["parentSession", "agentPreset"]
                .iter()
                .all(|key| header.get(*key).is_none_or(Value::is_string))
            && header
                .get("origin")
                .is_none_or(|value| matches!(value.as_str(), Some("subagent" | "side" | "rewind")))
            && header.as_object().unwrap().keys().all(|key| matches!(
                key.as_str(),
                "type"
                    | "version"
                    | "id"
                    | "createdAt"
                    | "delegationDepth"
                    | "cwd"
                    | "isSeeded"
                    | "parentSession"
                    | "agentPreset"
                    | "origin"
            )),
        INVALID
    );
    ensure!(
        !matches!(id, "" | "." | "..")
            && !cwd.is_empty()
            && file.parent().is_some_and(|p| p.ends_with(segment(id))),
        INVALID
    );
    let parent = header["parentSession"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    ensure!(header["origin"] != "subagent" || parent.is_some(), INVALID);
    Ok(Log {
        id: id.to_owned(),
        cwd: cwd.to_owned(),
        parent,
        revision,
        file,
    })
}

pub(super) fn scan(home: &Path) -> Result<Vec<Log>> {
    let root = home.join("sessions");
    if !root.try_exists()? {
        return Ok(vec![]);
    }
    ensure!(open(&root)?.metadata()?.is_dir(), INVALID);
    let mut logs = Vec::new();
    for project in fs::read_dir(root)?.flatten() {
        if !project.file_type()?.is_dir() || open(&project.path()).is_err() {
            continue;
        }
        let Ok(entries) = fs::read_dir(project.path()) else {
            continue;
        };
        for session in entries.flatten() {
            if !session.file_type()?.is_dir() || open(&session.path()).is_err() {
                continue;
            }
            let compressed = session.path().join(ZSTD);
            let plain = session.path().join(LOG);
            let file = match (compressed.exists(), plain.exists()) {
                (true, false) => compressed,
                (false, true) => plain,
                _ => continue,
            };
            if let Ok(log) = inspect(file) {
                logs.push(log);
            }
        }
    }
    Ok(logs)
}

pub(super) fn imported(target: &Path, log: &Log) -> bool {
    let dir = target
        .join("sessions")
        .join(project_dir(&log.cwd))
        .join(segment(&log.id));
    [ZSTD, LOG].iter().any(|name| {
        inspect(dir.join(name)).is_ok_and(|stored| stored.id == log.id && stored.cwd == log.cwd)
    })
}

type References = BTreeSet<(String, Option<String>)>;

fn references(value: &Value, legacy: bool, ids: &mut References) {
    let id = if legacy && value.is_string() {
        value.as_str()
    } else {
        value["attachmentId"].as_str()
    };
    if let Some(hex) = id.and_then(|s| s.strip_prefix("sha256:"))
        && hex.len() == 64
        && hex.bytes().all(|b| b.is_ascii_hexdigit())
    {
        ids.insert((hex.to_owned(), value["name"].as_str().map(str::to_owned)));
    }
    match value {
        Value::Object(obj) => {
            for (key, child) in obj {
                references(child, key == "attachments", ids);
            }
        }
        Value::Array(items) => items.iter().for_each(|v| references(v, legacy, ids)),
        _ => {}
    }
}

fn verify(mut file: File, hash: &str) -> Result<()> {
    ensure!(file.metadata()?.is_file(), ATTACHMENT);
    let mut digest = Sha256::new();
    io::copy(&mut file, &mut digest)?;
    ensure!(format!("{:x}", digest.finalize()) == hash, ATTACHMENT);
    Ok(())
}

fn object(src: &Path, dest: &Path, hash: &str) -> Result<()> {
    if dest.try_exists()? {
        return verify(open(dest)?, hash);
    }
    let mut staged = tempfile::NamedTempFile::new_in(dest.parent().context(ATTACHMENT)?)?;
    let mut file = open(src)?;
    ensure!(file.metadata()?.is_file(), ATTACHMENT);
    io::copy(&mut file, &mut staged)?;
    staged.rewind()?;
    verify(staged.as_file().try_clone()?, hash)?;
    if let Err(err) = staged.persist_noclobber(dest) {
        ensure!(err.error.kind() == io::ErrorKind::AlreadyExists, ATTACHMENT);
        verify(open(dest)?, hash)?;
    }
    Ok(())
}

fn attachment(src: &Path, target: &Path, hash: &str, name: Option<&str>) -> Result<()> {
    let base = directory(&directory(target, "attachments")?, "v1")?;
    let prefix = &hash[..2];
    let source = |kind: &str| {
        src.join("attachments/v1")
            .join(kind)
            .join(prefix)
            .join(hash)
    };
    let group = |kind: &str| directory(&directory(&base, kind)?, prefix);
    // A single digest can have several display names. Never import aliases
    // belonging to another conversation just because their content is equal.
    if let Some(name) = name {
        ensure!(
            !matches!(name, "" | "." | "..") && !name.contains(['/', '\\', ':']),
            ATTACHMENT
        );
        #[cfg(windows)]
        ensure!(
            crate::service::clipboard_images::valid_windows_name(name),
            ATTACHMENT
        );
        let alias = source("files").join(name);
        let blob = source("file-objects");
        if alias.try_exists()? || blob.try_exists()? {
            let canonical = group("file-objects")?.join(hash);
            object(
                if alias.try_exists()? { &alias } else { &blob },
                &canonical,
                hash,
            )?;
            let dest = directory(&group("files")?, hash)?.join(name);
            return object(&canonical, &dest, hash);
        }
    }
    let kind = if source("objects").try_exists()? {
        "objects"
    } else {
        "file-objects"
    };
    object(&source(kind), &group(kind)?.join(hash), hash)
}

pub(super) fn copy(source: &Path, target: &Path, log: &Log) -> Result<bool> {
    ensure!(
        log.file.starts_with(source.join("sessions")) && source != target,
        INVALID
    );
    ensure!(open(target)?.metadata()?.is_dir(), INVALID);
    if imported(target, log) {
        return Ok(false);
    }
    let mut file = open(&log.file)?;
    let mut bytes = Vec::new();
    (&mut file).take(LIMIT as u64 + 1).read_to_end(&mut bytes)?;
    ensure!(
        bytes.len() <= LIMIT && revision(&file.metadata()?, &bytes)? == log.revision,
        CHANGED
    );
    let decoded = if log.file.ends_with(ZSTD) {
        decode(&bytes, false)?
    } else {
        std::mem::take(&mut bytes)
    };
    let mut ids = BTreeSet::new();
    for line in decoded
        .split(|&b| b == b'\n')
        .filter(|line| !line.is_empty())
    {
        references(&serde_json::from_slice(line)?, false, &mut ids);
    }
    for (id, name) in ids {
        attachment(source, target, &id, name.as_deref()).context(ATTACHMENT)?;
    }
    // Mixed encodings anywhere under sessions/ make the Host reject the whole
    // library. Keep native zstd bytes; frame plaintext before exposing the log.
    if bytes.is_empty() {
        let end = decoded.iter().position(|&b| b == b'\n').context(INVALID)? + 1;
        raw_frame(&mut bytes, &decoded[..end]);
        if end < decoded.len() {
            raw_frame(&mut bytes, &decoded[end..]);
        }
    }
    let project = directory(&directory(target, "sessions")?, &project_dir(&log.cwd))?;
    let dir = directory(&project, &segment(&log.id))?;
    ensure!(!dir.join(LOG).try_exists()?, INVALID);
    let mut staged = tempfile::NamedTempFile::new_in(&dir)?;
    staged.write_all(&bytes)?;
    ensure!(inspect(log.file.clone())?.revision == log.revision, CHANGED);
    match staged.persist_noclobber(dir.join(ZSTD)) {
        Ok(_) => Ok(true),
        Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists && imported(target, log) => {
            Ok(false)
        }
        Err(e) => Err(e.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn homes() -> Result<(tempfile::TempDir, PathBuf, PathBuf)> {
        let temp = tempfile::tempdir()?;
        let root = temp.path().canonicalize()?;
        let src = root.join("source");
        let dest = root.join("target");
        fs::create_dir_all(src.join("sessions/--project--/chat"))?;
        fs::create_dir(&dest)?;
        Ok((temp, src, dest))
    }

    const HEADER: &str = "{\"type\":\"session\",\"version\":4,\"id\":\"chat\",\"cwd\":\"/project\",\"createdAt\":1,\"isSeeded\":false,\"delegationDepth\":0}\n";

    #[test]
    fn plain_import_is_framed_and_retry_keeps_existing_edits() -> Result<()> {
        let (_tmp, src, dest) = homes()?;
        let source = src.join("sessions/--project--/chat").join(LOG);
        fs::write(&source, HEADER)?;
        let log = scan(&src)?.pop().unwrap();
        let event = json!({"type":"session/title","seq":0,"time":1,"data":{"source":{"kind":"user"},"messageSeqs":[],"title":"研究项目"}});
        let updated = format!("{HEADER}{event}\n");
        fs::write(&source, &updated)?;
        assert_eq!(copy(&src, &dest, &log).unwrap_err().to_string(), CHANGED);
        let log = scan(&src)?.pop().unwrap();
        assert!(copy(&src, &dest, &log)?);
        let published = scan(&dest)?.pop().unwrap().file;
        assert!(published.ends_with(ZSTD));
        assert_eq!(decode(&fs::read(&published)?, false)?, updated.as_bytes());
        fs::write(&source, HEADER)?;
        assert!(!copy(&src, &dest, &scan(&src)?.pop().unwrap())?);
        assert_eq!(decode(&fs::read(&published)?, false)?, updated.as_bytes());
        Ok(())
    }

    #[test]
    fn selected_session_requires_its_own_attachments() -> Result<()> {
        let (_tmp, src, dest) = homes()?;
        let hash = format!("{:x}", Sha256::digest(b"report"));
        let record = json!({"data":{"attachmentId":format!("sha256:{hash}"),"name":"report.txt"}});
        let mut frames = Vec::new();
        raw_frame(&mut frames, HEADER.as_bytes());
        raw_frame(&mut frames, format!("{record}\n").as_bytes());
        fs::write(src.join("sessions/--project--/chat").join(ZSTD), &frames)?;
        let log = scan(&src)?.pop().unwrap();
        assert!(copy(&src, &dest, &log).is_err());
        assert!(!imported(&dest, &log));
        let files = Path::new("attachments/v1/files")
            .join(&hash[..2])
            .join(&hash);
        fs::create_dir_all(src.join(&files))?;
        fs::write(src.join(&files).join("report.txt"), "report")?;
        fs::write(src.join(&files).join("other.txt"), "report")?;
        assert!(copy(&src, &dest, &log)?);
        assert_eq!(fs::read(dest.join(&files).join("report.txt"))?, b"report");
        assert!(!dest.join(files).join("other.txt").exists());
        assert_eq!(fs::read(scan(&dest)?[0].file.clone())?, frames);
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn linked_sessions_and_targets_are_not_followed() -> Result<()> {
        let (_tmp, src, dest) = homes()?;
        let path = src.join("sessions/--project--/chat").join(LOG);
        fs::write(src.join("outside"), HEADER)?;
        std::os::unix::fs::symlink(src.join("outside"), &path)?;
        assert!(scan(&src)?.is_empty());
        fs::remove_file(&path)?;
        fs::write(path, HEADER)?;
        std::os::unix::fs::symlink(src.join("sessions"), dest.join("sessions"))?;
        assert!(copy(&src, &dest, &scan(&src)?[0]).is_err());
        assert!(!src.join("sessions/--project--/chat").join(ZSTD).exists());
        Ok(())
    }
}

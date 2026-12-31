use crate::types::{MigrationPreview, MigrationResult, now_ms};
use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};

pub const MIGRATION_SOURCES: &[&str] = &["claude-code", "codex", "omp", "zcode", "grok-build"];

pub fn source_directory(source: &str) -> Result<PathBuf> {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    match source {
        "claude-code" => Ok(home.join(".claude").join("projects")),
        "codex" => Ok(std::env::var("CODEX_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| home.join(".codex"))
            .join("sessions")),
        "omp" => Ok(home.join(".omp").join("sessions")),
        "zcode" => Ok(home.join(".zcode").join("sessions")),
        "grok-build" => Ok(home.join(".grok").join("sessions")),
        other => bail!("unsupported migration source: {other}"),
    }
}

pub fn preview_all_migrations() -> Vec<MigrationPreview> {
    MIGRATION_SOURCES
        .iter()
        .filter_map(|src| preview_migration(src, None).ok())
        .collect()
}

pub fn preview_migration(source: &str, override_dir: Option<&Path>) -> Result<MigrationPreview> {
    let dir = override_dir
        .map(Path::to_path_buf)
        .unwrap_or(source_directory(source)?);
    let files = collect_jsonl_files(&dir, 64);
    let titles: Vec<String> = files
        .iter()
        .take(20)
        .map(|p| {
            p.file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("session")
                .to_owned()
        })
        .collect();
    Ok(MigrationPreview {
        source: source.to_owned(),
        source_dir: dir.to_string_lossy().into_owned(),
        sessions_found: files.len(),
        session_titles: titles,
    })
}

pub fn run_migration(
    source: &str,
    dsh_home: &Path,
    dry_run: bool,
    override_dir: Option<&Path>,
) -> Result<MigrationResult> {
    let dir = override_dir
        .map(Path::to_path_buf)
        .unwrap_or(source_directory(source)?);
    let files = collect_jsonl_files(&dir, 200);
    let target_root = dsh_home.join("sessions").join(format!("--migrated-{source}--"));

    let mut imported = 0usize;
    let mut skipped = 0usize;

    for file in files {
        let stem = file
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("session");
        let dest_dir = target_root.join(format!("{source}-{stem}"));
        let dest_file = dest_dir.join("session.v4.jsonl");
        if dest_file.exists() {
            skipped += 1;
            continue;
        }
        let converted = convert_foreign_jsonl(source, stem, &file)?;
        if converted.is_empty() {
            skipped += 1;
            continue;
        }
        if !dry_run {
            fs::create_dir_all(&dest_dir)?;
            crate::store::write_atomic(&dest_file, converted.as_bytes(), false)?;
        }
        imported += 1;
    }

    Ok(MigrationResult {
        source: source.to_owned(),
        dry_run,
        imported,
        skipped,
        target_dir: target_root.to_string_lossy().into_owned(),
    })
}

fn convert_foreign_jsonl(source: &str, id: &str, path: &Path) -> Result<String> {
    let raw = fs::read_to_string(path)?;
    let chat = parse_chat(&raw);
    Ok(chat.render(source, &format!("migrated-{source}-{id}")))
}

#[derive(Default)]
struct Chat {
    cwd: String,
    messages: Vec<(&'static str, String)>,
}

fn parse_chat(raw: &str) -> Chat {
    let mut chat = Chat::default();
    for line in raw.lines() {
        let Ok(record) = serde_json::from_str::<Value>(line) else { continue };
        if chat.cwd.is_empty() {
            if let Some(cwd) = record["cwd"].as_str().or_else(|| record["payload"]["cwd"].as_str()) {
                chat.cwd = cwd.to_owned();
            }
        }
        // Codex also logs mirrored event_msg rows; only project response_item messages.
        let val = if record["type"] == "response_item" { &record["payload"] } else { &record };
        let role = val
            .get("role")
            .or_else(|| val.pointer("/message/role"))
            .or_else(|| val.get("type"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let text = val
            .get("text")
            .or_else(|| val.get("content"))
            .or_else(|| val.pointer("/message/content"))
            .and_then(|c| match c {
                Value::String(s) => Some(s.clone()),
                Value::Array(arr) => {
                    let joined: Vec<&str> = arr
                        .iter()
                        .filter_map(|p| p.get("text").and_then(Value::as_str))
                        .collect();
                    if joined.is_empty() {
                        None
                    } else {
                        Some(joined.join("\n"))
                    }
                }
                _ => None,
            });
        let Some(text) = text else {
            continue;
        };
        if text.trim().is_empty() {
            continue;
        }
        let ev_type = match role {
            "user" | "human" => "user/message",
            "assistant" | "model" => "assistant/message",
            _ => continue,
        };
        chat.messages.push((ev_type, text));
    }
    chat
}

impl Chat {
    fn render(&self, source: &str, id: &str) -> String {
        if self.messages.is_empty() { return String::new(); }
        let ts = now_ms();
        let mut header = json!({"type":"session", "version":4, "id":id,
            "createdAt":ts, "isSeeded":false, "delegationDepth":0});
        if !self.cwd.is_empty() { header["cwd"] = json!(self.cwd); }
        let mut out = format!("{header}\n");
        let mut seq = 0u64;
        let mut append = |kind: &str, data: Value| {
            let mut event = json!({"type":kind,"seq":seq,"time":ts,"data":data});
            if kind.ends_with("/message") { event["surfaceOp"] = json!("append"); }
            out.push_str(&event.to_string());
            out.push('\n');
            seq += 1;
        };
        let mut turn = 0usize;
        let mut step = 0usize;
        let mut answered = false;
        for (kind, text) in &self.messages {
            let user = *kind == "user/message";
            if turn == 0 || user || answered {
                if turn > 0 {
                    append("step/end", json!({"turn":turn,"step":step}));
                    if user { append("turn/end", json!({"turn":turn,"reason":{"kind":"completed"}})); }
                }
                if turn == 0 || user {
                    turn += 1;
                    step = 0;
                    append("turn/start", json!({"turn":turn}));
                }
                step += 1;
                append("step/start", json!({"turn":turn,"step":step}));
                if turn == 1 && step == 1 {
                    append("system/message", json!({"turn":turn,"step":step,"message":{
                        "id":uuid::Uuid::new_v4().to_string(),"role":"system","content":[],"source":{"kind":"system-prompt"}}}));
                }
            }
            let content = json!([{"type":"text","text":text}]);
            let mid = uuid::Uuid::new_v4().to_string();
            if user {
                append(kind, json!({"id":mid,"role":"user","source":{"kind":"user"},"content":content}));
            } else {
                append(kind, json!({"turn":turn,"step":step,"stream":[],"message":{
                    "id":mid,"role":"assistant","source":{"kind":"model","provider":format!("migrated:{source}"),"model":source},"content":content}}));
            }
            answered = !user;
        }
        append("step/end", json!({"turn":turn,"step":step}));
        append("turn/end", json!({"turn":turn,"reason":{"kind":"completed"}}));
        out
    }
}

fn collect_jsonl_files(dir: &Path, limit: usize) -> Vec<PathBuf> {
    let mut out = Vec::new();
    walk_jsonl(dir, limit, 0, &mut out);
    out
}

fn walk_jsonl(dir: &Path, limit: usize, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 4 || out.len() >= limit || !dir.exists() {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        if out.len() >= limit {
            break;
        }
        let p = entry.path();
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            walk_jsonl(&p, limit, depth + 1, out);
        } else if kind.is_file() && p.extension().and_then(|e| e.to_str()) == Some("jsonl") {
            out.push(p);
        }
    }
}

const FOREIGN_LIMIT: usize = 1000;
const FILE_LIMIT: u64 = 32 * 1024 * 1024;

fn digest(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(data))
}

fn foreign_key(source: &str, path: &Path) -> String {
    let mut bytes = source.as_bytes().to_vec();
    bytes.push(0);
    bytes.extend_from_slice(path.as_os_str().as_encoded_bytes());
    digest(&bytes)
}

fn foreign_files(root: &Path) -> Result<Vec<PathBuf>> {
    if !root.try_exists()? { return Ok(vec![]); }
    let root = root.canonicalize()?;
    if !root.is_dir() { bail!("foreign/not-directory"); }
    fs::read_dir(&root)?;
    Ok(collect_jsonl_files(&root, FOREIGN_LIMIT + 1))
}

fn snapshot(path: &Path, root: &Path) -> Result<(Chat, String, u64)> {
    use std::io::Read;
    if !path.canonicalize()?.starts_with(root.canonicalize()?) || !path.symlink_metadata()?.is_file() {
        bail!("foreign/invalid-file");
    }
    let file = fs::File::open(path)?;
    let info = file.metadata()?;
    if !info.is_file() || info.len() > FILE_LIMIT { bail!("foreign/invalid-size"); }
    let mut raw = String::new();
    file.take(FILE_LIMIT + 1).read_to_string(&mut raw)?;
    if raw.len() as u64 != info.len() { bail!("foreign/changed"); }
    let chat = parse_chat(&raw);
    if chat.messages.is_empty() { bail!("foreign/no-messages"); }
    let updated = info.modified()?.duration_since(std::time::UNIX_EPOCH)?.as_millis() as u64;
    Ok((chat, digest(raw.as_bytes()), updated))
}

fn local_cwd(cwd: &str) -> bool {
    Path::new(cwd).is_absolute() && !cwd.starts_with("//") && !cwd.starts_with(r"\\") && Path::new(cwd).is_dir()
}

pub(crate) fn foreign_listing(source: &str, root: &Path) -> Result<Value> {
    let files = foreign_files(root)?;
    let mut rows = vec![];
    let mut skipped = 0usize;
    let mut remaining = 256 * 1024 * 1024u64;
    let mut truncated = files.len() > FOREIGN_LIMIT;
    for file in files.iter().take(FOREIGN_LIMIT) {
        let size = file.metadata().map(|m| m.len()).unwrap_or(0);
        if size > FILE_LIMIT { skipped += 1; continue; }
        if size > remaining { truncated = true; break; }
        remaining -= size;
        let Ok((chat, revision, updated)) = snapshot(file, root) else { skipped += 1; continue };
        let first = chat.messages.iter().find(|m| m.0 == "user/message").unwrap_or(&chat.messages[0]);
        let title: String = first.1.trim().chars().filter(|c| !c.is_control()).take(160).collect();
        rows.push(json!({"key":foreign_key(source, file),"revision":revision,"title":title,
            "cwd":chat.cwd,"updatedAt":updated,"present":local_cwd(&chat.cwd)}));
    }
    rows.sort_by_key(|r| std::cmp::Reverse(r["updatedAt"].as_u64()));
    Ok(json!({"rows":rows,"skipped":skipped,"truncated":truncated}))
}

// Same UTF-16 slug as session-persistence-jsonl's projectKey.
pub(crate) fn project_dir(cwd: &str) -> String {
    if cwd.is_empty() { return "_no-cwd".into(); }
    let mut slug = String::new();
    let mut separator = false;
    for code in cwd.encode_utf16() {
        let ch = char::from_u32(code as u32).unwrap_or('\u{fffd}');
        if matches!(ch, '/' | '\\' | ':') {
            if !separator { slug.push('-'); }
            separator = true;
        } else {
            separator = false;
            if ch.is_ascii_alphanumeric() || "._-".contains(ch) { slug.push(ch); }
            else { slug.push_str(&format!("~{code:04X}")); }
        }
    }
    let slug = slug.trim_start_matches('-');
    let slug = if slug.is_empty() { "root" } else { slug };
    format!("--{}--", &slug[..slug.len().min(251)])
}

// RFC 8878 single-segment frame, raw blocks. The Host reads the header
// independently of the event frame. No native codec or subprocess required.
pub(crate) fn raw_frame(out: &mut Vec<u8>, bytes: &[u8]) {
    out.extend_from_slice(&[0x28, 0xb5, 0x2f, 0xfd, 0xa0]);
    out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    let mut blocks = bytes.chunks(128 * 1024).peekable();
    while let Some(block) = blocks.next() {
        let header = ((block.len() as u32) << 3) | u32::from(blocks.peek().is_none());
        out.extend_from_slice(&header.to_le_bytes()[..3]);
        out.extend_from_slice(block);
    }
}

// Match dsh-tui's UUIDv5 namespace for stable Claude/Codex conversation ids.
// Nonstandard filenames use the opaque file key to keep same-stem files distinct.
fn imported_id(source: &str, path: &Path, key: &str) -> String {
    let stem = path.file_stem().and_then(|x| x.to_str()).unwrap_or("");
    let candidate = match source {
        "claude-code" => stem,
        "codex" if stem.starts_with("rollout-") => stem.get(stem.len().saturating_sub(36)..).unwrap_or(""),
        _ => "",
    };
    let identity = if uuid::Uuid::parse_str(candidate).is_ok() { candidate } else { key };
    let mut hash = ring::digest::Context::new(&ring::digest::SHA1_FOR_LEGACY_USE_ONLY);
    hash.update(&[0x9f, 0x1d, 0x3a, 0x72, 0x6c, 0x55, 0x4c, 0x8e,
                  0xb0, 0x2f, 0x6d, 0x69, 0x67, 0x72, 0x61, 0x74]);
    hash.update(format!("{source}:{identity}").as_bytes());
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&hash.finish().as_ref()[..16]);
    bytes[6] = (bytes[6] & 15) | 0x50;
    bytes[8] = (bytes[8] & 63) | 0x80;
    uuid::Uuid::from_bytes(bytes).to_string()
}

pub(crate) fn import_foreign(source: &str, root: &Path, home: &Path, key: &str, revision: &str) -> Result<String> {
    // Never accept a path or destination id from a client.
    let Some(file) = foreign_files(root)?.into_iter().take(FOREIGN_LIMIT)
        .find(|p| foreign_key(source, p) == key) else { bail!("foreign/not-found") };
    let (chat, current, _) = snapshot(&file, root)?;
    if current != revision { bail!("foreign/changed: rescan before importing"); }
    let id = imported_id(source, &file, key);
    let mut dir = home.to_owned();
    for segment in ["sessions", &project_dir(&chat.cwd), &id] {
        dir.push(segment);
        match fs::create_dir(&dir) {
            Ok(()) => (),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && dir.symlink_metadata()?.is_dir() => (),
            Err(e) => return Err(e.into()),
        }
    }
    let dest = dir.join("session.v4.jsonl.zstd");
    if dest.try_exists()? {
        if !dest.symlink_metadata()?.is_file() { bail!("foreign/invalid-destination"); }
        return Ok(id);
    }
    if !chat.cwd.is_empty() && !local_cwd(&chat.cwd) { bail!("foreign/missing-directory"); }
    let log = chat.render(source, &id);
    let (header, body) = log.as_bytes().split_at(log.find('\n').unwrap() + 1);
    let mut frames = Vec::new();
    raw_frame(&mut frames, header);
    raw_frame(&mut frames, body);
    // Publish without replacing a concurrent import or subsequent Host appends.
    let stage = dir.join(format!("{}.tmp", uuid::Uuid::new_v4()));
    crate::store::write_atomic(&stage, &frames, true)?;
    let result = fs::hard_link(&stage, &dest);
    let _ = fs::remove_file(stage);
    if let Err(e) = result {
        if e.kind() != std::io::ErrorKind::AlreadyExists || !dest.symlink_metadata()?.is_file() {
            return Err(e.into());
        }
    }
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn imports_foreign_claude_jsonl_idempotently() {
        let src = tempdir().unwrap();
        let home = tempdir().unwrap();
        let sample = concat!(
            "{\"role\":\"user\",\"content\":\"Hello from Claude\"}\n",
            "{\"role\":\"assistant\",\"content\":\"Hi back\"}\n"
        );
        fs::write(src.path().join("chat-01.jsonl"), sample).unwrap();

        let preview = preview_migration("claude-code", Some(src.path())).unwrap();
        assert_eq!(preview.sessions_found, 1);

        let dry = run_migration("claude-code", home.path(), true, Some(src.path())).unwrap();
        assert_eq!(dry.imported, 1);
        assert!(!Path::new(&dry.target_dir).exists());

        let first = run_migration("claude-code", home.path(), false, Some(src.path())).unwrap();
        assert_eq!(first.imported, 1);
        assert_eq!(first.skipped, 0);

        let second = run_migration("claude-code", home.path(), false, Some(src.path())).unwrap();
        assert_eq!(second.imported, 0);
        assert_eq!(second.skipped, 1);
    }

    #[test]
    fn one_confirmed_snapshot_only_and_no_overwrite() {
        let src = tempdir().unwrap();
        let home = tempdir().unwrap();
        for sub in ["a", "b"] {
            let dir = src.path().join(sub);
            fs::create_dir(&dir).unwrap();
            let record = json!({"type":"response_item","payload":{"role":"user","content":[{"type":"input_text","text":sub}]}});
            fs::write(dir.join("same.jsonl"), format!("{record}\n")).unwrap();
        }
        let listing = foreign_listing("codex", src.path()).unwrap();
        let rows = listing["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 2);
        assert_ne!(rows[0]["key"], rows[1]["key"]);
        let row = rows.iter().find(|r| r["title"] == "a").unwrap();
        let key = row["key"].as_str().unwrap();
        let rev = row["revision"].as_str().unwrap();
        let import = |key: &str, rev: &str| import_foreign("codex", src.path(), home.path(), key, rev);
        assert!(import("../a/same.jsonl", rev).is_err());
        assert!(import(key, "stale").is_err());
        assert!(!home.path().join("sessions").exists());
        let id = import(key, rev).unwrap();
        let root = home.path().join("sessions/_no-cwd");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
        let dest = root.join(&id).join("session.v4.jsonl.zstd");
        let bytes = fs::read(&dest).unwrap();
        assert_eq!(&bytes[..5], &[0x28, 0xb5, 0x2f, 0xfd, 0xa0]);
        let end = 12 + u32::from_le_bytes(bytes[5..9].try_into().unwrap()) as usize;
        let header: Value = serde_json::from_slice(&bytes[12..end]).unwrap();
        assert_eq!(header["id"], id);
        let events: Vec<Value> = std::str::from_utf8(&bytes[end + 12..]).unwrap().lines()
            .map(|line| serde_json::from_str(line).unwrap()).collect();
        assert_eq!(events[0]["seq"], 0);
        assert_eq!(events[3]["data"]["content"][0]["text"], "a");
        assert_eq!(events.last().unwrap()["type"], "turn/end");
        fs::write(&dest, b"updated by host").unwrap();
        assert_eq!(import(key, rev).unwrap(), id);
        assert_eq!(fs::read(&dest).unwrap(), b"updated by host");
        fs::write(src.path().join("a/same.jsonl"), r#"{"role":"user","text":"changed"}"#).unwrap();
        assert!(import(key, rev).is_err());
    }

    #[test]
    fn nested_claude_text_and_project_keys() {
        let chat = parse_chat(r#"{"cwd":"/demo","message":{"role":"assistant","content":[{"type":"text","text":"Hi"}]}}"#);
        assert_eq!(chat.cwd, "/demo");
        assert_eq!(chat.messages[0].1, "Hi");
        assert_eq!(project_dir(r"C:\用户\demo"), "--C-~7528~6237-demo--");
    }
}

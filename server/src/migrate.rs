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
    let ts = now_ms();
    let header = json!({
        "version": 4,
        "id": format!("migrated-{source}-{id}"),
        "createdAt": ts,
        "isSeeded": true,
        "origin": format!("migrate:{source}")
    });
    let mut lines = vec![header.to_string()];
    let mut seq = 1u64;

    for raw_line in raw.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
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
        let ev = json!({
            "type": ev_type,
            "seq": seq,
            "time": ts + seq,
            "surfaceOp": "append",
            "data": { "source": {"kind": if ev_type == "user/message" { "user" } else { "model" }},
                "content": [{ "type": "text", "text": text }] }
        });
        lines.push(ev.to_string());
        seq += 1;
    }

    if lines.len() <= 1 {
        return Ok(String::new());
    }
    Ok(format!("{}\n", lines.join("\n")))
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
        if p.is_dir() {
            walk_jsonl(&p, limit, depth + 1, out);
        } else if p.extension().and_then(|e| e.to_str()) == Some("jsonl") {
            out.push(p);
        }
    }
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
}

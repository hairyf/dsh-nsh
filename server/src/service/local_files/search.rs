use super::{Dir, Result, Value, ensure, joined, json, link, require_str, valid_name};
use crate::service::file_preview::TEXT_LIMIT;
use std::io::Read;

// Return only lines the source preview can reveal. Both per-file and total reads
// are bounded, including when a file grows while it is being read.
const BYTE_BUDGET: usize = 32 * 1024 * 1024;
const ENTRY_BUDGET: usize = 10_000;

pub(super) fn find(root: &Dir, params: Value) -> Result<Value> {
    let query = require_str(&params, "query")?.trim().to_lowercase();
    ensure!(!query.is_empty() && query.len() <= 2048, "files/search-query");
    let limit = params["limit"].as_u64().unwrap_or(50).clamp(1, 100) as usize;
    let mut items = Vec::new();
    let mut truncated = false;
    let mut budget = BYTE_BUDGET;
    let mut remaining = ENTRY_BUDGET;
    let mut dirs = vec![(String::new(), 0)];
    let mut bytes = Vec::new();
    'search: while let Some((directory, depth)) = dirs.pop() {
        let entries = if directory.is_empty() {
            root.entries()?
        } else {
            let Ok(entries) = root.read_dir(&directory) else { continue };
            entries
        };
        for entry in entries.flatten() {
            if remaining == 0 || budget == 0 {
                truncated = true;
                break 'search;
            }
            remaining -= 1;
            let Ok(name) = entry.file_name().into_string() else { continue };
            if valid_name(&name).is_err() || matches!(name.as_str(),
                ".git" | "node_modules" | "target" | ".nsh" | "dist" | "references") {
                continue;
            }
            let path = joined(&directory, &name);
            let Ok(meta) = root.symlink_metadata(&path) else { continue };
            if link(&meta) { continue; }
            if meta.is_dir() {
                if depth < 16 { dirs.push((path, depth + 1)); } else { truncated = true; }
                continue;
            }
            if !meta.is_file() || meta.len() == 0 { continue; }
            let Ok(file) = root.open(&path) else { continue };
            bytes.clear();
            let read = file.take(TEXT_LIMIT.min(budget) as u64).read_to_end(&mut bytes);
            budget -= bytes.len();
            if read.is_err() || bytes.contains(&0) { continue; }
            let text = match std::str::from_utf8(&bytes) {
                Ok(text) => text,
                Err(e) if e.error_len().is_none() && meta.len() > bytes.len() as u64 =>
                    std::str::from_utf8(&bytes[..e.valid_up_to()])?,
                Err(_) => continue,
            };
            truncated |= meta.len() > bytes.len() as u64;
            for (index, line) in text.lines().enumerate() {
                let Some(found) = line.to_lowercase().find(&query) else { continue };
                if items.len() == limit {
                    truncated = true;
                    break 'search;
                }
                let start = line.floor_char_boundary(found.saturating_sub(80));
                let end = line.floor_char_boundary(start + 360);
                items.push(json!({"path": path, "line": index + 1, "snippet": line[start..end].trim()}));
            }
        }
    }
    Ok(json!({"items": items, "truncated": truncated}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn finds_utf8_lines_and_skips_binary_ignored_and_linked_files() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path();
        fs::create_dir(root.join("src"))?;
        fs::create_dir(root.join("target"))?;
        fs::write(root.join("src/test.md"), "标题\nOne 示例\r\nONE 示例")?;
        fs::write(root.join("binary"), "\0One 示例")?;
        fs::write(root.join("target/copy"), "One 示例")?;
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("src"), root.join("link"))?;
        let dir = Dir::open_ambient_dir(root, cap_std::ambient_authority())?;
        let result = find(&dir, json!({"query":"one 示例", "limit":1}))?;
        assert_eq!(result["items"], json!([{"path":"src/test.md", "line":2, "snippet":"One 示例"}]));
        assert_eq!(result["truncated"], true);
        let result = find(&dir, json!({"query":"one 示例"}))?;
        assert_eq!(result["items"].as_array().unwrap().len(), 2);
        assert_eq!(result["truncated"], false);
        Ok(())
    }
}

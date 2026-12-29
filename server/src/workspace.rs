use crate::pty::{PtyBackend, PtyBuffer};
use crate::transcript::parse_unified_diff;
use crate::types::{
    DoctorCheck, DoctorReport, FileEntry, GitStatusInfo, PullRequestInfo, TerminalSessionInfo,
};
use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};

pub fn resolve_safe_path(root: &Path, rel: &str) -> Result<PathBuf> {
    let canonical_root = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let candidate = if rel.is_empty() || rel == "." {
        canonical_root.clone()
    } else {
        let rel_path = Path::new(rel);
        if rel_path.is_absolute() {
            rel_path.to_path_buf()
        } else {
            for comp in rel_path.components() {
                if matches!(comp, Component::ParentDir) {
                    bail!("path traversal outside workspace root is rejected: {rel}");
                }
            }
            canonical_root.join(rel_path)
        }
    };
    let resolved = fs::canonicalize(&candidate).unwrap_or(candidate);
    if !resolved.starts_with(&canonical_root) {
        bail!("path escapes workspace root: {rel}");
    }
    Ok(resolved)
}

pub fn list_directory(root: &Path, rel: &str) -> Result<Vec<FileEntry>> {
    list_directory_with_options(root, rel, false)
}

pub fn list_directory_with_options(root: &Path, rel: &str, include_ignored: bool) -> Result<Vec<FileEntry>> {
    let dir = resolve_safe_path(root, rel)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(&dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !include_ignored && matches!(name.as_str(), ".git" | "node_modules" | "target" | ".nsh") {
            continue;
        }
        let meta = entry.metadata()?;
        entries.push(FileEntry {
            name,
            path: entry.path().to_string_lossy().into_owned(),
            is_dir: meta.is_dir(),
            size_bytes: if meta.is_file() { meta.len() } else { 0 },
        });
    }
    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
    Ok(entries)
}

pub fn read_workspace_file(root: &Path, rel: &str, max_bytes: usize) -> Result<String> {
    let path = resolve_safe_path(root, rel)?;
    use std::io::Read;
    let file = fs::File::open(&path).with_context(|| format!("failed to read {}", path.display()))?;
    let mut bytes = Vec::new();
    file.take(max_bytes as u64).read_to_end(&mut bytes)?;
    let slice = &bytes[..bytes.len().min(max_bytes)];
    Ok(String::from_utf8_lossy(slice).into_owned())
}

pub fn search_workspace_files(root: &Path, query: &str, limit: usize) -> Result<Vec<FileEntry>> {
    let needle = query.trim().to_ascii_lowercase();
    let canonical_root = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let mut results = Vec::new();
    walk_files(&canonical_root, &canonical_root, &needle, limit.max(1), 0, &mut results);
    Ok(results)
}

fn walk_files(
    root: &Path,
    dir: &Path,
    needle: &str,
    limit: usize,
    depth: usize,
    out: &mut Vec<FileEntry>,
) {
    if depth > 6 || out.len() >= limit {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        if out.len() >= limit {
            break;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if matches!(
            name.as_str(),
            ".git" | "node_modules" | "target" | ".nsh" | "dist" | "references"
        ) {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        if needle.is_empty() || rel.to_ascii_lowercase().contains(needle) {
            out.push(FileEntry {
                name,
                path: rel,
                is_dir: meta.is_dir(),
                size_bytes: if meta.is_file() { meta.len() } else { 0 },
            });
        }
        if meta.is_dir() {
            walk_files(root, &path, needle, limit, depth + 1, out);
        }
    }
}

pub fn git_status_info(cwd: &Path) -> GitStatusInfo {
    let branch_out = crate::install::background_command("git")
        .args(["rev-parse", "--abbrev-ref", "HEAD"])
        .current_dir(cwd)
        .output();
    let Ok(branch_out) = branch_out else {
        return GitStatusInfo {
            is_repo: false,
            branch: String::new(),
            head_short: String::new(),
            dirty_count: 0,
            worktrees: Vec::new(),
            changed_files: Vec::new(),
            pull_request: None,
        };
    };
    if !branch_out.status.success() {
        return GitStatusInfo {
            is_repo: false,
            branch: String::new(),
            head_short: String::new(),
            dirty_count: 0,
            worktrees: Vec::new(),
            changed_files: Vec::new(),
            pull_request: None,
        };
    }

    let branch = String::from_utf8_lossy(&branch_out.stdout).trim().to_owned();
    let head_short = crate::install::background_command("git")
        .args(["rev-parse", "--short", "HEAD"])
        .current_dir(cwd)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
        .unwrap_or_default();

    let porcelain = crate::install::background_command("git")
        .args(["status", "--porcelain"])
        .current_dir(cwd)
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();
    let dirty_count = porcelain.lines().filter(|l| !l.trim().is_empty()).count();

    let diff_raw = crate::install::background_command("git")
        .args(["diff", "--unified=3"])
        .current_dir(cwd)
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();
    let changed_files = parse_unified_diff(&diff_raw);

    let worktrees = crate::install::background_command("git")
        .args(["worktree", "list", "--porcelain"])
        .current_dir(cwd)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .filter_map(|l| l.strip_prefix("worktree ").map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();

    let pull_request = probe_github_pr(cwd);

    GitStatusInfo {
        is_repo: true,
        branch,
        head_short,
        dirty_count,
        worktrees,
        changed_files,
        pull_request,
    }
}

fn probe_github_pr(cwd: &Path) -> Option<PullRequestInfo> {
    let out = crate::install::background_command("gh")
        .args([
            "pr",
            "view",
            "--json",
            "number,title,state,url,reviewDecision,statusCheckRollup",
        ])
        .current_dir(cwd)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let val: Value = serde_json::from_slice(&out.stdout).ok()?;
    let mut passed = 0usize;
    let mut failed = 0usize;
    let mut pending = 0usize;
    if let Some(checks) = val.get("statusCheckRollup").and_then(Value::as_array) {
        for c in checks {
            let conclusion = c
                .get("conclusion")
                .or_else(|| c.get("state"))
                .and_then(Value::as_str)
                .unwrap_or("");
            match conclusion {
                "SUCCESS" | "NEUTRAL" | "SKIPPED" => passed += 1,
                "FAILURE" | "ERROR" | "TIMED_OUT" => failed += 1,
                _ => pending += 1,
            }
        }
    }
    Some(PullRequestInfo {
        number: val.get("number").and_then(Value::as_u64)?,
        title: val.get("title").and_then(Value::as_str).unwrap_or("").to_owned(),
        state: val.get("state").and_then(Value::as_str).unwrap_or("OPEN").to_owned(),
        url: val.get("url").and_then(Value::as_str).unwrap_or("").to_owned(),
        checks_passed: passed,
        checks_failed: failed,
        checks_pending: pending,
        review_decision: val
            .get("reviewDecision")
            .and_then(Value::as_str)
            .unwrap_or("NONE")
            .to_owned(),
    })
}

pub fn run_foreground_shell(cwd: &Path, command_line: &str) -> Result<Value> {
    let output = if cfg!(windows) {
        crate::install::background_command("pwsh")
            .args(["-NoProfile", "-Command", command_line])
            .current_dir(cwd)
            .output()
            .or_else(|_| {
                crate::install::background_command("powershell")
                    .args(["-NoProfile", "-Command", command_line])
                    .current_dir(cwd)
                    .output()
            })?
    } else {
        crate::install::background_command("sh")
            .args(["-lc", command_line])
            .current_dir(cwd)
            .output()?
    };

    Ok(json!({
        "exitCode": output.status.code().unwrap_or(-1),
        "stdout": String::from_utf8_lossy(&output.stdout),
        "stderr": String::from_utf8_lossy(&output.stderr)
    }))
}

pub fn available_shells() -> Vec<String> {
    let candidates: &[&str] = if cfg!(windows) {
        &["cmd.exe", "bash", "pwsh", "powershell"]
    } else {
        &["zsh", "bash", "fish", "sh"]
    };
    let mut found: Vec<String> = candidates
        .iter()
        .filter(|s| which::which(s).is_ok())
        .map(|s| (*s).to_owned())
        .collect();
    if found.is_empty() {
        found.push(if cfg!(windows) { "cmd" } else { "sh" }.to_owned());
    }
    found
}

struct ActiveTerminal {
    info: TerminalSessionInfo,
    pty: PtyBackend,
    buffer: Arc<Mutex<PtyBuffer>>,
}

pub struct TerminalManager {
    sessions: Mutex<BTreeMap<String, ActiveTerminal>>,
}

impl Default for TerminalManager {
    fn default() -> Self {
        Self::new()
    }
}

impl TerminalManager {
    pub fn new() -> Self {
        Self {
            sessions: Mutex::new(BTreeMap::new()),
        }
    }

    pub fn list(&self) -> Vec<TerminalSessionInfo> {
        let mut guard = self.sessions.lock().unwrap();
        let mut out = Vec::new();
        for term in guard.values_mut() {
            term.info.running = term.pty.is_running();
            term.info.buffer = term.buffer.lock().unwrap().snapshot();
            out.push(term.info.clone());
        }
        out
    }

    pub fn create(
        &self,
        cwd: &Path,
        shell: Option<&str>,
        title: Option<&str>,
        owner: &str,
        cols: Option<u16>,
        rows: Option<u16>,
    ) -> Result<TerminalSessionInfo> {
        self.create_with_path(cwd, shell, title, owner, cols, rows, None)
    }

    pub(crate) fn create_with_path(
        &self,
        cwd: &Path,
        shell: Option<&str>,
        title: Option<&str>,
        owner: &str,
        cols: Option<u16>,
        rows: Option<u16>,
        path: Option<std::ffi::OsString>,
    ) -> Result<TerminalSessionInfo> {
        let chosen = shell
            .map(str::to_owned)
            .unwrap_or_else(|| available_shells().into_iter().next().unwrap_or_else(|| "sh".to_owned()));
        let cols = cols.unwrap_or(80).clamp(20, 500);
        let rows = rows.unwrap_or(24).clamp(5, 200);
        let buffer = Arc::new(Mutex::new(PtyBuffer::default()));
        let pty = PtyBackend::spawn_with_path(&chosen, cwd, cols, rows, Arc::clone(&buffer), path)?;

        let id = format!("term-{}", uuid::Uuid::new_v4());
        let info = TerminalSessionInfo {
            id: id.clone(),
            title: title
                .filter(|t| !t.trim().is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| chosen.clone()),
            shell: chosen,
            cwd: cwd.to_string_lossy().into_owned(),
            owner: owner.to_owned(),
            running: true,
            cols,
            rows,
            buffer: String::new(),
        };

        self.sessions.lock().unwrap().insert(
            id,
            ActiveTerminal {
                info: info.clone(),
                pty,
                buffer,
            },
        );
        Ok(info)
    }

    pub fn read(&self, id: &str, offset: u64) -> Result<Value> {
        let mut guard = self.sessions.lock().unwrap();
        let term = guard
            .get_mut(id)
            .ok_or_else(|| anyhow!("terminal {id} not found"))?;
        term.info.running = term.pty.is_running();
        let (next_offset, data, reset) = term.buffer.lock().unwrap().read_since(offset);
        Ok(json!({
            "id": id,
            "offset": next_offset,
            "data": data,
            "reset": reset,
            "running": term.info.running,
            "title": term.info.title,
            "cols": term.info.cols,
            "rows": term.info.rows
        }))
    }

    pub fn write(&self, id: &str, data: &str) -> Result<()> {
        let mut guard = self.sessions.lock().unwrap();
        let term = guard
            .get_mut(id)
            .ok_or_else(|| anyhow!("terminal {id} not found"))?;
        term.pty.write(data.as_bytes())
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<()> {
        let mut guard = self.sessions.lock().unwrap();
        let term = guard
            .get_mut(id)
            .ok_or_else(|| anyhow!("terminal {id} not found"))?;
        let cols = cols.clamp(20, 500);
        let rows = rows.clamp(5, 200);
        term.pty.resize(cols, rows)?;
        term.info.cols = cols;
        term.info.rows = rows;
        Ok(())
    }

    pub fn rename(&self, id: &str, title: &str) -> Result<()> {
        let mut guard = self.sessions.lock().unwrap();
        let term = guard
            .get_mut(id)
            .ok_or_else(|| anyhow!("terminal {id} not found"))?;
        term.info.title = title.trim().to_owned();
        Ok(())
    }

    pub fn close(&self, id: &str) -> Result<()> {
        if let Some(mut term) = self.sessions.lock().unwrap().remove(id) {
            term.pty.kill();
        }
        Ok(())
    }
}

impl Drop for TerminalManager {
    fn drop(&mut self) {
        let mut guard = self.sessions.lock().unwrap();
        for (_, mut term) in std::mem::take(&mut *guard) {
            term.pty.kill();
        }
    }
}

pub fn run_doctor(dsh_home: &Path, profile: &str) -> DoctorReport {
    let mut checks = Vec::new();

    match crate::install::installed_candidate(dsh_home) {
        Some(bin)
            if !bin
                .version
                .as_deref()
                .is_some_and(crate::install::supported_engine) =>
        {
            checks.push(DoctorCheck {
                id: "dsh-cli".to_owned(),
                label: "DeepSeek Harness runtime".to_owned(),
                ok: false,
                detail: crate::types::EngineMismatch::new(&bin).to_string(),
                remediation: Some(format!(
                    "Select DSH {} and retry.",
                    crate::install::DSH_VERSION
                )),
            });
        }
        Some(bin) => checks.push(DoctorCheck {
            id: "dsh-cli".to_owned(),
            label: "DeepSeek Harness runtime".to_owned(),
            ok: true,
            detail: format!(
                "{} ({}, {})",
                bin.path,
                bin.source,
                bin.version.as_deref().unwrap_or("unknown")
            ),
            remediation: None,
        }),
        None => checks.push(DoctorCheck {
            id: "dsh-cli".to_owned(),
            label: "DeepSeek Harness runtime".to_owned(),
            ok: false,
            detail: "Not installed locally (auto-download ready on first launch)".to_owned(),
            remediation: Some("Launch dsh-nsh or run `dsh-nsh-server serve` to download automatically.".to_owned()),
        }),
    }

    let profile_dir = dsh_home.join("profiles").join(profile);
    checks.push(DoctorCheck {
        id: "profile".to_owned(),
        label: format!("Profile `{profile}`"),
        ok: profile_dir.join("package.json").exists(),
        detail: profile_dir.to_string_lossy().into_owned(),
        remediation: Some("Profile is auto-initialized on first backend start.".to_owned()),
    });

    let node_ver = crate::install::runtime_command(&crate::tools::node(dsh_home), dsh_home)
        .arg("--version")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned());
    let node_ok = node_ver
        .as_deref()
        .map(crate::install::node_version_supported)
        .unwrap_or(false);
    checks.push(DoctorCheck {
        id: "node".to_owned(),
        label: "Node.js fallback runtime".to_owned(),
        ok: node_ok,
        detail: node_ver.unwrap_or_else(|| "Not installed (standalone PyPI wheel needs no Node)".to_owned()),
        remediation: if node_ok {
            None
        } else {
            Some("Optional: standalone runtime wheel requires neither Node nor Python.".to_owned())
        },
    });

    let git_ok = which::which("git").is_ok();
    checks.push(DoctorCheck {
        id: "git".to_owned(),
        label: "Git CLI".to_owned(),
        ok: git_ok,
        detail: if git_ok { "Available".to_owned() } else { "Not found on PATH".to_owned() },
        remediation: if git_ok { None } else { Some("Install Git for diffs, branches, and worktrees.".to_owned()) },
    });

    let creds_exists = dsh_home.join(".credentials.yaml").exists();
    checks.push(DoctorCheck {
        id: "credentials".to_owned(),
        label: "DSH credential store".to_owned(),
        ok: creds_exists,
        detail: dsh_home.join(".credentials.yaml").to_string_lossy().into_owned(),
        remediation: if creds_exists {
            None
        } else {
            Some("Sign in via DeepSeek account or add a Model Channel key.".to_owned())
        },
    });

    let all_ok = checks.iter().filter(|c| c.id == "dsh-cli" || c.id == "git").all(|c| c.ok);
    DoctorReport {
        ok: all_ok,
        platform: std::env::consts::OS.to_owned(),
        arch: std::env::consts::ARCH.to_owned(),
        dsh_home: dsh_home.to_string_lossy().into_owned(),
        profile: profile.to_owned(),
        checks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn rejects_path_traversal_and_searches_workspace() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(dir.path().join("src/main.rs"), "fn main() {}").unwrap();

        assert!(resolve_safe_path(dir.path(), "../outside.txt").is_err());
        let text = read_workspace_file(dir.path(), "src/main.rs", 1024).unwrap();
        assert_eq!(text, "fn main() {}");

        let hits = search_workspace_files(dir.path(), "main.rs", 20).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].path, "src/main.rs");
    }
}

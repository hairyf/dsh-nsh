use super::DshNshService;
use anyhow::{Result, anyhow};
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

const DSH_PACKAGE: &str = "@deepseek-ai/dsh";
const INSPECT_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_ALLOWLIST_RETRIES: usize = 4;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInstallProgress {
    pub spec: String,
    pub running: bool,
    pub line: String,
    pub error: Option<String>,
}

fn is_dsh_package(name: &str) -> bool {
    name == DSH_PACKAGE || name.starts_with("@deepseek-ai/dsh-")
}

fn unquote(spec: &str) -> &str {
    for q in ['"', '\''] {
        if let Some(rest) = spec.strip_prefix(q).and_then(|s| s.strip_suffix(q)) {
            return rest.trim();
        }
    }
    spec
}

fn has_drive_prefix(spec: &str) -> bool {
    let b = spec.as_bytes();
    b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'/' || b[2] == b'\\')
}

fn is_local_spec(spec: &str) -> bool {
    spec.starts_with("link:")
        || spec.starts_with("file:")
        || spec.starts_with('/')
        || spec.starts_with("\\\\")
        || spec.starts_with("./")
        || spec.starts_with("../")
        || spec.starts_with(".\\")
        || spec.starts_with("..\\")
        || has_drive_prefix(spec)
}

fn normalize_local_spec(spec: &str) -> String {
    let raw = spec
        .strip_prefix("link:")
        .or_else(|| spec.strip_prefix("file:"))
        .unwrap_or(spec)
        .trim();
    let stripped = raw.trim_start_matches('/');
    let path = if has_drive_prefix(stripped) { stripped } else { raw };
    let forward = path.replace('\\', "/");
    let clean = forward.trim_end_matches('/');
    format!("link:{clean}")
}

fn is_bare_package_spec(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || is_local_spec(trimmed) || trimmed.contains(':') || trimmed.contains('\\') {
        return false;
    }
    if let Some(rest) = trimmed.strip_prefix('@') {
        let Some((scope, after_scope)) = rest.split_once('/') else {
            return false;
        };
        !scope.is_empty() && !after_scope.is_empty() && !after_scope.contains('@') && !after_scope.contains('/')
    } else {
        !trimmed.contains('@') && !trimmed.contains('/')
    }
}

fn package_name_of_spec(raw: &str) -> Option<String> {
    let trimmed = unquote(raw.trim());
    if trimmed.is_empty() || is_local_spec(trimmed) || trimmed.contains(':') || trimmed.contains('\\') {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix('@') {
        let (scope, after_scope) = rest.split_once('/')?;
        if scope.is_empty() || after_scope.is_empty() {
            return None;
        }
        let name = after_scope.split('@').next().unwrap_or(after_scope);
        if name.is_empty() {
            None
        } else {
            Some(format!("@{scope}/{name}"))
        }
    } else {
        let name = trimmed.split('@').next().unwrap_or(trimmed);
        if name.is_empty() { None } else { Some(name.to_owned()) }
    }
}

fn encode_registry_name(name: &str) -> String {
    name.replace('/', "%2F")
}

fn parse_runtime_version(raw: &str) -> Option<Version> {
    let trimmed = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    if let Ok(v) = Version::parse(trimmed) {
        return Some(v);
    }
    // Extract first semver-like token if surrounded by label text (e.g. "dsh 0.3.0-rc.4")
    for token in trimmed.split_whitespace() {
        let t = token.trim_start_matches('v').trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-');
        if let Ok(v) = Version::parse(t) {
            return Some(v);
        }
    }
    None
}

fn parse_partial_version(raw: &str) -> (u64, u64, u64, Option<semver::Prerelease>) {
    let s = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    let (core, pre) = match s.split_once('-') {
        Some((c, p)) => (c, semver::Prerelease::new(p).ok()),
        None => (s, None),
    };
    let mut parts = core.split('.');
    let major = parts.next().and_then(|x| x.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|x| x.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|x| x.parse::<u64>().ok()).unwrap_or(0);
    (major, minor, patch, pre)
}

fn compare_core(a: &Version, b: (u64, u64, u64, &Option<semver::Prerelease>)) -> std::cmp::Ordering {
    let b_ver = Version {
        major: b.0,
        minor: b.1,
        patch: b.2,
        pre: b.3.clone().unwrap_or(semver::Prerelease::EMPTY),
        build: semver::BuildMetadata::EMPTY,
    };
    a.cmp(&b_ver)
}

fn matches_comparator(ver: &Version, comp: &str) -> bool {
    let c = comp.trim();
    if c.is_empty() || c == "*" || c.eq_ignore_ascii_case("x") || c == "latest" {
        return true;
    }
    if c.starts_with("workspace:") {
        return true;
    }
    if let Some(rest) = c.strip_prefix(">=") {
        let (maj, min, pat, pre) = parse_partial_version(rest);
        return compare_core(ver, (maj, min, pat, &pre)).is_ge();
    }
    if let Some(rest) = c.strip_prefix("<=") {
        let (maj, min, pat, pre) = parse_partial_version(rest);
        return compare_core(ver, (maj, min, pat, &pre)).is_le();
    }
    if let Some(rest) = c.strip_prefix('>') {
        let (maj, min, pat, pre) = parse_partial_version(rest);
        return compare_core(ver, (maj, min, pat, &pre)).is_gt();
    }
    if let Some(rest) = c.strip_prefix('<') {
        let (maj, min, pat, pre) = parse_partial_version(rest);
        return compare_core(ver, (maj, min, pat, &pre)).is_lt();
    }
    if let Some(rest) = c.strip_prefix('^') {
        let (maj, min, pat, pre) = parse_partial_version(rest);
        let lower_ok = compare_core(ver, (maj, min, pat, &pre)).is_ge();
        if !lower_ok {
            return false;
        }
        // npm prerelease rule: ^0.3.0-rc.1 allows 0.3.x prereleases or >=0.3.0 <0.4.0
        let upper = if maj > 0 {
            (maj + 1, 0, 0)
        } else if min > 0 {
            (0, min + 1, 0)
        } else {
            (0, 0, pat + 1)
        };
        let upper_ver = Version::new(upper.0, upper.1, upper.2);
        return ver < &upper_ver;
    }
    if let Some(rest) = c.strip_prefix('~') {
        let (maj, min, pat, pre) = parse_partial_version(rest);
        let lower_ok = compare_core(ver, (maj, min, pat, &pre)).is_ge();
        let upper = Version::new(maj, min + 1, 0);
        return lower_ok && ver < &upper;
    }
    let clean = c.strip_prefix('=').unwrap_or(c);
    // Support x-ranges like 0.3.x or 1.x
    if clean.contains('x') || clean.contains('X') || clean.contains('*') {
        let mut parts = clean.split('.');
        let p0 = parts.next();
        let p1 = parts.next();
        if let Some(m) = p0.and_then(|x| x.parse::<u64>().ok()) {
            if ver.major != m {
                return false;
            }
            if let Some(n) = p1.and_then(|x| x.parse::<u64>().ok()) {
                return ver.minor == n;
            }
            return true;
        }
        return true;
    }
    let (maj, min, pat, pre) = parse_partial_version(clean);
    compare_core(ver, (maj, min, pat, &pre)).is_eq()
}

fn satisfies_npm_range(ver: &Version, raw_range: &str) -> bool {
    let trimmed = raw_range.trim();
    if trimmed.is_empty() || trimmed == "*" || trimmed.starts_with("workspace:") {
        return true;
    }
    for alt in trimmed.split("||") {
        let alt = alt.trim();
        if alt.is_empty() {
            continue;
        }
        // Check prerelease compatibility: if runtime is prerelease, comparator set matches
        // if all comparators match (handles ^0.3.0-rc.1 matching 0.3.0-rc.4 and >=0.3.0-rc.1 <0.4.0)
        if let Some((left, right)) = alt.split_once(" - ") {
            if matches_comparator(ver, &format!(">={}", left.trim()))
                && matches_comparator(ver, &format!("<={}", right.trim()))
            {
                return true;
            }
            continue;
        }
        let tokens: Vec<&str> = alt.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }
        // If runtime is prerelease and range does not mention prerelease, still reject unless exact/caret match
        let any_pre = !ver.pre.is_empty();
        let range_has_pre = alt.contains('-');
        if any_pre && !range_has_pre {
            // Allow wildcard or explicit >=/< bounds that still cover core version
            let stripped = alt.trim();
            if stripped != "*" && !stripped.starts_with(">=") && !stripped.starts_with("<=") && !stripped.starts_with('<') && !stripped.starts_with('>') {
                continue;
            }
        }
        if tokens.iter().all(|t| matches_comparator(ver, t)) {
            return true;
        }
    }
    false
}

fn is_deprecated(manifest: &Value) -> bool {
    manifest
        .get("deprecated")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
}

fn manifest_compatible(manifest: &Value, runtime: &Version) -> bool {
    if let Some(dsh_engine) = manifest
        .pointer("/engines/dsh")
        .and_then(Value::as_str)
    {
        return satisfies_npm_range(runtime, dsh_engine);
    }
    if let Some(peers) = manifest.get("peerDependencies").and_then(Value::as_object) {
        let mut saw_dsh = false;
        for (name, raw) in peers {
            if !is_dsh_package(name) {
                continue;
            }
            let Some(range) = raw.as_str() else {
                return false;
            };
            saw_dsh = true;
            if !satisfies_npm_range(runtime, range) {
                return false;
            }
        }
        if saw_dsh {
            return true;
        }
    }
    true
}

fn select_compatible_version(packument: &Value, runtime_raw: &str) -> Result<Option<String>> {
    let Some(runtime) = parse_runtime_version(runtime_raw) else {
        return Ok(None);
    };
    let Some(versions) = packument.get("versions").and_then(Value::as_object) else {
        return Ok(None);
    };
    if versions.is_empty() {
        return Ok(None);
    }
    let mut best: Option<Version> = None;
    for (ver_str, manifest) in versions {
        if is_deprecated(manifest) {
            continue;
        }
        let Ok(ver) = Version::parse(ver_str.trim()) else {
            continue;
        };
        if !manifest_compatible(manifest, &runtime) {
            continue;
        }
        if best.as_ref().is_none_or(|b| &ver > b) {
            best = Some(ver);
        }
    }
    Ok(best.map(|v| v.to_string()))
}

fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            while let Some(&n) = chars.peek() {
                if n.is_ascii_digit() || n == ';' {
                    chars.next();
                } else {
                    break;
                }
            }
            if chars.peek() == Some(&'m') {
                chars.next();
            }
        } else {
            out.push(c);
        }
    }
    out
}

const ERROR_MARKERS: [&str; 14] = [
    "ERR_",
    "error",
    "Error",
    "failed",
    "✖",
    "not recognized",
    "not found",
    "No such file",
    "cannot find",
    "Cannot find",
    "EACCES",
    "ENOENT",
    "找不到",
    "无法",
];

fn pick_error_message(output: &str) -> String {
    let lines: Vec<String> = output
        .split('\n')
        .map(|l| strip_ansi(l).trim().to_owned())
        .filter(|l| !l.is_empty() && !l.starts_with("Progress:") && !l.starts_with("Downloading "))
        .collect();
    let matched: Vec<&str> = lines
        .iter()
        .map(String::as_str)
        .filter(|l| ERROR_MARKERS.iter().any(|m| l.contains(m)))
        .take(8)
        .collect();
    let picked = if !matched.is_empty() {
        matched.join("\n")
    } else {
        let start = lines.len().saturating_sub(5);
        lines[start..].join("\n")
    };
    let clean = picked.trim();
    if clean.is_empty() {
        "Plugin installation failed".to_owned()
    } else {
        clean.chars().take(800).collect()
    }
}

fn parse_allowlist_keys(output: &str) -> Vec<String> {
    let mut keys: Vec<String> = Vec::new();
    let clean = strip_ansi(output);
    let lines: Vec<&str> = clean.lines().collect();
    let push_unique = |list: &mut Vec<String>, k: String| {
        if !k.is_empty() && !list.iter().any(|x| x == &k) {
            list.push(k);
        }
    };
    for (idx, line) in lines.iter().enumerate() {
        if line.trim() == "allowBuilds:" {
            for next in lines.iter().skip(idx + 1) {
                let trimmed = next.trim_start();
                if trimmed.len() == next.len() {
                    break;
                }
                if let Some(key) = trimmed.strip_suffix(": true") {
                    push_unique(&mut keys, key.trim().to_owned());
                }
            }
        }
        if let Some(sub) = line.split("Ignored build scripts:").nth(1) {
            for token in sub.split([',', ' ']) {
                let t = token.trim();
                if t.is_empty() {
                    continue;
                }
                let name = t.rsplit_once('@').map_or(t, |(n, _)| n).trim();
                push_unique(&mut keys, name.to_owned());
            }
        }
        if line.trim() == "onlyBuiltDependencies:" {
            for next in lines.iter().skip(idx + 1) {
                let trimmed = next.trim_start();
                if let Some(rest) = trimmed.strip_prefix('-') {
                    let item = rest.trim().trim_matches(['"', '\'']);
                    push_unique(&mut keys, item.to_owned());
                } else if !next.starts_with(' ') && !next.starts_with('\t') && !trimmed.is_empty() {
                    break;
                }
            }
        }
    }
    keys
}

fn sanitize_pnpm_workspace_yaml(profile_dir: &Path) -> Result<()> {
    let path = profile_dir.join("pnpm-workspace.yaml");
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Ok(());
    };
    let trimmed = raw.trim();
    if !trimmed.starts_with('{') {
        return Ok(());
    }
    let mut entries: Vec<(String, bool)> = Vec::new();
    let inner = trimmed.trim_start_matches('{').trim_end_matches('}');
    if let Some(pos) = inner.find("allowBuilds") {
        let rest = &inner[pos + "allowBuilds".len()..];
        if let Some(start) = rest.find('{') {
            let block = &rest[start + 1..];
            let end = block.find('}').unwrap_or(block.len());
            for pair in block[..end].split(',') {
                let Some((k, v)) = pair.rsplit_once(':') else {
                    continue;
                };
                let key = k.trim().trim_matches(['"', '\'']);
                let val = v.trim();
                if key.is_empty() {
                    continue;
                }
                if val.eq_ignore_ascii_case("true") {
                    entries.push((key.to_owned(), true));
                } else if val.eq_ignore_ascii_case("false") {
                    entries.push((key.to_owned(), false));
                }
                // Skip pnpm's "set this to true or false" placeholder
            }
        }
    }
    let mut out = String::new();
    if !entries.is_empty() {
        out.push_str("allowBuilds:\n");
        for (k, v) in entries {
            let q = if k.contains(':') || k.contains('@') || k.contains('/') {
                format!("\"{k}\"")
            } else {
                k
            };
            out.push_str(&format!("  {q}: {v}\n"));
        }
    }
    std::fs::write(&path, out)?;
    Ok(())
}

fn merge_pnpm_allowlist(profile_dir: &Path, new_keys: &[String]) -> Result<bool> {
    if new_keys.is_empty() {
        return Ok(false);
    }
    let _ = sanitize_pnpm_workspace_yaml(profile_dir);
    let path = profile_dir.join("pnpm-workspace.yaml");
    let existing = std::fs::read_to_string(&path).unwrap_or_default();
    let mut existing_keys = BTreeSet::new();
    for line in existing.lines() {
        let t = line.trim();
        if let Some(k) = t.strip_suffix(": true") {
            existing_keys.insert(k.trim().trim_matches(['"', '\'']).to_owned());
        } else if let Some(rest) = t.strip_prefix('-') {
            existing_keys.insert(rest.trim().trim_matches(['"', '\'']).to_owned());
        }
    }
    let missing: Vec<&String> = new_keys
        .iter()
        .filter(|k| !existing_keys.contains(k.as_str()))
        .collect();
    if missing.is_empty() {
        return Ok(false);
    }
    std::fs::create_dir_all(profile_dir)?;
    let mut content = existing;
    if !content.is_empty() && !content.ends_with('\n') {
        content.push('\n');
    }
    if content.contains("allowBuilds:") {
        let mut out = String::new();
        let mut inserted = false;
        for line in content.lines() {
            out.push_str(line);
            out.push('\n');
            if !inserted && line.trim() == "allowBuilds:" {
                for k in &missing {
                    let q = if k.contains(':') || k.contains('@') || k.contains('/') {
                        format!("\"{k}\"")
                    } else {
                        (*k).clone()
                    };
                    out.push_str(&format!("  {q}: true\n"));
                }
                inserted = true;
            }
        }
        content = out;
    } else {
        content.push_str("allowBuilds:\n");
        for k in &missing {
            let q = if k.contains(':') || k.contains('@') || k.contains('/') {
                format!("\"{k}\"")
            } else {
                (*k).clone()
            };
            content.push_str(&format!("  {q}: true\n"));
        }
    }
    if content.contains("onlyBuiltDependencies:") {
        let mut out = String::new();
        let mut inserted = false;
        for line in content.lines() {
            out.push_str(line);
            out.push('\n');
            if !inserted && line.trim() == "onlyBuiltDependencies:" {
                for k in &missing {
                    out.push_str(&format!("  - \"{k}\"\n"));
                }
                inserted = true;
            }
        }
        content = out;
    } else {
        content.push_str("onlyBuiltDependencies:\n");
        for k in &missing {
            content.push_str(&format!("  - \"{k}\"\n"));
        }
    }
    std::fs::write(&path, content)?;
    Ok(true)
}

impl DshNshService {
    pub fn plugin_install_progress(&self) -> Value {
        let state = self.plugin_install.lock().unwrap().clone();
        serde_json::to_value(state).unwrap_or_else(|_| json!({ "spec": "", "running": false, "line": "", "error": null }))
    }

    fn set_install_progress(&self, spec: &str, running: bool, line: String, error: Option<String>) {
        let mut guard = self.plugin_install.lock().unwrap();
        guard.spec = spec.to_owned();
        guard.running = running;
        guard.line = line;
        guard.error = error;
    }

    fn update_install_line(&self, line: String) {
        let mut guard = self.plugin_install.lock().unwrap();
        guard.line = line;
    }

    async fn resolve_compatible_spec(&self, raw_spec: &str) -> Result<String> {
        let trimmed = unquote(raw_spec.trim());
        if trimmed.is_empty() {
            return Err(anyhow!("Plugin spec is empty"));
        }
        if is_local_spec(trimmed) {
            return Ok(normalize_local_spec(trimmed));
        }
        if !is_bare_package_spec(trimmed) {
            return Ok(trimmed.to_owned());
        }
        let runtime_ver = self.runtime.status().dsh_version;
        let Some(runtime_ver) = runtime_ver.filter(|v| !v.trim().is_empty()) else {
            return Ok(trimmed.to_owned());
        };
        let url = format!("https://registry.npmjs.org/{}", encode_registry_name(trimmed));
        let client = crate::environment::client(&self.dsh_home, reqwest::Client::builder())
            .timeout(INSPECT_TIMEOUT)
            .build()
            .ok();
        let Some(client) = client else {
            return Ok(trimmed.to_owned());
        };
        let Ok(resp) = client
            .get(&url)
            .header("accept", "application/vnd.npm.install-v1+json")
            .header("user-agent", "dsh-nsh")
            .send()
            .await
        else {
            return Ok(trimmed.to_owned());
        };
        if !resp.status().is_success() {
            return Ok(trimmed.to_owned());
        }
        let Ok(packument) = resp.json::<Value>().await else {
            return Ok(trimmed.to_owned());
        };
        match select_compatible_version(&packument, &runtime_ver)? {
            Some(ver) => {
                let pinned = format!("{trimmed}@{ver}");
                self.update_install_line(format!("Resolved {pinned} (for DSH {runtime_ver})"));
                Ok(pinned)
            }
            None => {
                if packument.get("versions").and_then(Value::as_object).is_some_and(|m| !m.is_empty()) {
                    Err(anyhow!("没有与当前 DSH ({runtime_ver}) 兼容的 {trimmed} 版本"))
                } else {
                    Ok(trimmed.to_owned())
                }
            }
        }
    }

    fn local_dsh_bin(&self) -> Option<PathBuf> {
        let status = self.runtime.status();
        if let Some(bin) = status.dsh_bin {
            let p = PathBuf::from(bin);
            if p.exists() {
                return Some(p);
            }
        }
        crate::install::detect_dsh(&self.dsh_home).map(|info| PathBuf::from(info.path))
    }

    pub(super) async fn install_plugin_smart(&self, params: &Value) -> Result<Value> {
        let raw_spec = params["spec"]
            .as_str()
            .ok_or_else(|| anyhow!("missing required string `spec`"))?
            .trim()
            .to_owned();
        if raw_spec.is_empty() {
            return Ok(json!({
                "application": "failed",
                "error": { "code": "invalid-spec", "diagnostic": "请输入插件包名或标识" }
            }));
        }

        self.set_install_progress(&raw_spec, true, "正在解析兼容版本…".to_owned(), None);

        let resolved_spec = match self.resolve_compatible_spec(&raw_spec).await {
            Ok(s) => s,
            Err(e) => {
                let msg = e.to_string();
                self.set_install_progress(&raw_spec, false, msg.clone(), Some(msg.clone()));
                return Ok(json!({
                    "application": "failed",
                    "error": { "code": "incompatible", "diagnostic": msg }
                }));
            }
        };

        let profile = self.runtime.status().profile;
        if let Some(dsh_bin) = self.local_dsh_bin() {
            if let Err(err) = crate::tools::ensure(&self.dsh_home).await {
                self.set_install_progress(&raw_spec, false, err.to_string(), Some(err.to_string()));
                return Err(err);
            }
            let profile_dir = self.dsh_home.join("profiles").join(&profile);
            let _ = sanitize_pnpm_workspace_yaml(&profile_dir);
            let mut last_output = String::new();
            let mut succeeded = false;
            for attempt in 0..=MAX_ALLOWLIST_RETRIES {
                let cmd_line = format!("dsh plugin --profile {profile} add {resolved_spec}");
                self.update_install_line(if attempt == 0 {
                    cmd_line
                } else {
                    format!("重试 ({attempt}): {cmd_line}")
                });

                let mut launch = crate::install::build_dsh_command(&dsh_bin, &self.dsh_home);
                crate::tools::configure(&self.dsh_home, &mut launch)?;
                let mut cmd = Command::from(launch);
                cmd.args(["plugin", "--profile", &profile, "add", &resolved_spec])
                    .env("DSH_HOME", &self.dsh_home)
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped());
                #[cfg(windows)]
                {
                    cmd.creation_flags(0x0800_0000);
                }

                let mut child = match cmd.spawn() {
                    Ok(c) => c,
                    Err(e) => {
                        let msg = format!("无法启动 dsh plugin: {e}");
                        self.set_install_progress(&raw_spec, false, msg.clone(), Some(msg.clone()));
                        return Ok(json!({
                            "application": "failed",
                            "error": { "code": "spawn-failed", "diagnostic": msg }
                        }));
                    }
                };

                let stdout = child.stdout.take();
                let stderr = child.stderr.take();
                let mut out_lines = Vec::new();
                let mut s_out = stdout.map(|s| BufReader::new(s).lines());
                let mut s_err = stderr.map(|s| BufReader::new(s).lines());
                loop {
                    tokio::select! {
                        line = async {
                            match s_out.as_mut() {
                                Some(r) => r.next_line().await,
                                None => std::future::pending().await,
                            }
                        } => {
                            match line {
                                Ok(Some(l)) => {
                                    let clean = strip_ansi(&l).trim().to_owned();
                                    if !clean.is_empty() {
                                        self.update_install_line(clean.clone());
                                        out_lines.push(clean);
                                    }
                                }
                                _ => { s_out = None; }
                            }
                        }
                        line = async {
                            match s_err.as_mut() {
                                Some(r) => r.next_line().await,
                                None => std::future::pending().await,
                            }
                        } => {
                            match line {
                                Ok(Some(l)) => {
                                    let clean = strip_ansi(&l).trim().to_owned();
                                    if !clean.is_empty() {
                                        self.update_install_line(clean.clone());
                                        out_lines.push(clean);
                                    }
                                }
                                _ => { s_err = None; }
                            }
                        }
                    }
                    if s_out.is_none() && s_err.is_none() {
                        break;
                    }
                }

                let status = child.wait().await;
                last_output = out_lines.join("\n");
                let keys = parse_allowlist_keys(&last_output);
                let ok = status.as_ref().is_ok_and(|s| s.success());
                if !keys.is_empty() && attempt < MAX_ALLOWLIST_RETRIES {
                    if merge_pnpm_allowlist(&profile_dir, &keys).unwrap_or(false) {
                        continue;
                    }
                }
                if ok {
                    succeeded = true;
                    break;
                }
                break;
            }

            if succeeded {
                if let Some(pkg_name) = package_name_of_spec(&resolved_spec)
                    .or_else(|| package_name_of_spec(&raw_spec))
                    && let Ok(conn) = self.host_connection().await
                {
                    self.update_install_line(format!("正在启用 {pkg_name}…"));
                    if let Ok(value) = conn
                        .rpc_call(
                            "pluginManager/setBundleEnabled",
                            json!({ "name": pkg_name, "enabled": true }),
                        )
                        .await
                        && value.get("application").and_then(Value::as_str).is_some()
                    {
                        self.set_install_progress(&raw_spec, false, String::new(), None);
                        return Ok(value);
                    }
                }
                self.set_install_progress(&raw_spec, false, String::new(), None);
                return Ok(json!({
                    "application": "restart-required",
                    "restartReason": "plugin-installed"
                }));
            }
            let err_msg = pick_error_message(&last_output);
            self.set_install_progress(&raw_spec, false, err_msg.clone(), Some(err_msg.clone()));
            return Ok(json!({
                "application": "failed",
                "error": { "code": "install-failed", "diagnostic": err_msg }
            }));
        }

        // Remote fallback when no local DSH binary is present
        self.update_install_line(format!("pluginManager/installBundle {resolved_spec}"));
        let conn = self.host_connection().await?;
        match conn
            .rpc_call("pluginManager/installBundle", json!({ "spec": resolved_spec }))
            .await
        {
            Ok(mut value) => {
                if value.get("application").and_then(Value::as_str) == Some("failed") {
                    let diag = value
                        .pointer("/error/diagnostic")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_owned();
                    let cleaned = pick_error_message(&diag);
                    if let Some(err_obj) = value.get_mut("error").and_then(Value::as_object_mut) {
                        err_obj.insert("diagnostic".to_owned(), Value::String(cleaned.clone()));
                    }
                    self.set_install_progress(&raw_spec, false, cleaned.clone(), Some(cleaned));
                } else {
                    self.set_install_progress(&raw_spec, false, String::new(), None);
                }
                Ok(value)
            }
            Err(e) => {
                let msg = pick_error_message(&e.to_string());
                self.set_install_progress(&raw_spec, false, msg.clone(), Some(msg.clone()));
                Ok(json!({
                    "application": "failed",
                    "error": { "code": "install-failed", "diagnostic": msg }
                }))
            }
        }
    }
}

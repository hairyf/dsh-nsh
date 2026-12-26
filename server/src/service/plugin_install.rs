use super::{DshConnection, DshNshService};
use anyhow::{Result, anyhow, ensure};
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

const DSH_PACKAGE: &str = "@deepseek-ai/dsh";
const INSPECT_TIMEOUT: Duration = Duration::from_secs(10);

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

fn read_manifest(dir: &Path) -> Option<Value> {
    let file = dir.join("package.json");
    let meta = file.symlink_metadata().ok()?;
    if !meta.is_file() || meta.len() > 1024 * 1024 {
        return None;
    }
    serde_json::from_slice(&std::fs::read(file).ok()?).ok()
}

fn installed_package(root: &Path, base: &Path, name: &str) -> Option<(PathBuf, Value)> {
    if !is_bare_package_spec(name) || name.split('/').any(|s| s.starts_with('.')) {
        return None;
    }
    let dir = base.join(name).canonicalize().ok()?;
    if !dir.starts_with(root) {
        return None;
    }
    let package = read_manifest(&dir)?;
    (package["name"] == name).then_some((dir, package))
}

// Follow the active pnpm links, not another version left in the virtual store.
fn peer_conflict(modules: &Path, bundle: &str, diagnostic: &str) -> Option<String> {
    let (prefix, _) = diagnostic.split_once("' does not provide an export named '")?;
    let (_, missing) = prefix.rsplit_once("requested module '")?;
    if !is_dsh_package(missing) {
        return None;
    }
    let root = modules.canonicalize().ok()?;
    let (dir, manifest) = installed_package(&root, &root, bundle)?;
    let resolve = |from: &Path, name: &str| {
        from.ancestors()
            .take_while(|p| p.starts_with(&root))
            .find_map(|p| {
                let base = if p == root {
                    p.to_owned()
                } else {
                    p.join("node_modules")
                };
                installed_package(&root, &base, name)
            })
    };
    for name in manifest["peerDependencies"]
        .as_object()?
        .keys()
        .filter(|n| is_dsh_package(n))
    {
        let Some((path, package)) = resolve(&dir, name) else {
            continue;
        };
        let Some(range) = package["peerDependencies"][missing].as_str() else {
            continue;
        };
        let Some((_, peer)) = resolve(&path, missing) else {
            continue;
        };
        let version = Version::parse(peer["version"].as_str()?).ok()?;
        if Version::parse(range).map_or_else(
            |_| semver::VersionReq::parse(range).is_ok_and(|req| !req.matches(&version)),
            |exact| exact != version,
        ) {
            let consumer = Version::parse(package["version"].as_str()?).ok()?;
            return Some(format!(
                "DSH 依赖冲突：{name}@{consumer} 需要 {missing}@{range}，实际为 {version}。请在本应用重新安装 {bundle}，使用 DSH 提供的依赖，然后重启运行时。\n{diagnostic}"
            ));
        }
    }
    None
}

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

#[derive(Debug, Serialize)]
pub(super) struct ExpectedPackage<'a> {
    name: &'a str,
    version: &'a str,
}

// Only exact registry identities are pinnable. Do not treat tags, paths, git
// refs or tarballs containing '@' as package versions (DSH install-spec.ts).
fn pinned_package(spec: &str) -> Option<ExpectedPackage<'_>> {
    let (name, version) = spec.rsplit_once('@')?;
    let valid_part = |part: &str| {
        let alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
        part.bytes().next().is_some_and(alnum)
            && part.bytes().all(|b| alnum(b) || b"._~-".contains(&b))
    };
    let valid = if let Some(scoped) = name.strip_prefix('@') {
        let (scope, package) = scoped.split_once('/')?;
        valid_part(scope) && valid_part(package)
    } else {
        valid_part(name)
    };
    (name.len() <= 214 && valid && Version::parse(version).is_ok())
        .then_some(ExpectedPackage { name, version })
}

pub(super) fn expected_package<'a>(spec: &'a str, params: &Value) -> Result<Option<ExpectedPackage<'a>>> {
    let spec = unquote(spec.trim());
    ensure!(!spec.is_empty() && !spec.starts_with('-') && !spec.chars().any(char::is_control), "plugins/invalid-spec");
    let pinned = pinned_package(spec);
    if !params["expected"].is_null() {
        ensure!(pinned.is_some() && params["expected"] == json!(pinned), "plugins/unexpected-package");
    }
    Ok(pinned)
}

// The CLI has already released DSH's lock. Check the active direct dependency
// before asking the original Host to enable it; never rewrite a profile here.
fn verify_installed(profile: &Path, expected: &ExpectedPackage<'_>) -> Result<(), &'static str> {
    let direct = read_manifest(profile).is_some_and(|manifest| {
        ["dependencies", "devDependencies", "optionalDependencies"]
            .iter().any(|key| manifest[*key][expected.name].is_string())
    });
    let package = profile.join("node_modules").canonicalize().ok()
        .and_then(|root| installed_package(&root, &root, expected.name));
    let Some((_, package)) = package.filter(|(_, p)| direct && p["version"] == expected.version) else {
        return Err("unexpected-package");
    };
    if !package["dsh"]["bundle"].is_object() {
        return Err("not-bundle");
    }
    Ok(())
}

fn cli_registry(value: &Value) -> Result<Option<String>> {
    if value.is_null() {
        return Ok(None);
    }
    let invalid = || anyhow!("plugins/invalid-registry");
    let raw = value.as_str().ok_or_else(invalid)?;
    // The URL becomes a single CLI argument (also through Windows .cmd
    // launchers). Reject secrets, expansion and shell syntax before logging.
    ensure!(raw.bytes().all(|b| b.is_ascii_alphanumeric() || b":/._-~+[]".contains(&b)), invalid());
    let mut url = url::Url::parse(raw).map_err(|_| invalid())?;
    ensure!(matches!(url.scheme(), "http" | "https") && url.has_host()
        && raw.split_once("://").is_some_and(|(scheme, rest)| scheme.eq_ignore_ascii_case(url.scheme()) && !rest.starts_with('/')), invalid());
    if !url.path().ends_with('/') {
        url.path_segments_mut().map_err(|_| invalid())?.push("");
    }
    Ok(Some(url.into()))
}

// DSH supplies the plugin peers. Match its profile template even in profiles
// created before a pnpm workspace existed. Leave build policy to pnpm.
fn plugin_add_args(profile: &str, spec: &str, registry: Option<&str>, exact: bool) -> Vec<String> {
    let mut args = ["plugin", "--profile", profile, "add", spec, "--config.auto-install-peers=false"]
        .map(str::to_owned).to_vec();
    if exact {
        args.push("--save-exact".into());
    }
    if let Some(url) = registry {
        args.push(format!("--registry={url}"));
    }
    args
}

impl DshNshService {
    pub(super) fn diagnose_activation(&self, bundle: &str, value: &mut Value) {
        if value["application"] != "failed" {
            return;
        }
        let Some(diag) = value.pointer("/error/diagnostic").and_then(Value::as_str) else {
            return;
        };
        let modules = self
            .dsh_home
            .join("profiles")
            .join(self.runtime.status().profile)
            .join("node_modules");
        if let Some(message) = peer_conflict(&modules, bundle, diag) {
            value["error"]["diagnostic"] = Value::String(message);
        }
    }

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

    async fn resolve_compatible_spec(&self, raw_spec: &str, registry: Option<&str>) -> Result<String> {
        let trimmed = unquote(raw_spec.trim());
        if trimmed.is_empty() {
            return Err(anyhow!("Plugin spec is empty"));
        }
        if is_local_spec(trimmed) {
            return Ok(normalize_local_spec(trimmed));
        }
        // A private registry must never send its package name to public npm.
        // Let DSH/pnpm apply that registry's auth and compatibility checks.
        if registry.is_some() || !is_bare_package_spec(trimmed) {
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

    pub(super) async fn install_plugin_smart(
        &self, conn: &DshConnection, profile: &str, params: &Value,
    ) -> Result<Value> {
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

        let expected = expected_package(&raw_spec, params)?;
        let registry = cli_registry(&params["registry"])?;
        self.set_install_progress(&raw_spec, true, "正在解析兼容版本…".to_owned(), None);

        let resolved_spec = match self.resolve_compatible_spec(&raw_spec, registry.as_deref()).await {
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

        if let Some(dsh_bin) = self.local_dsh_bin() {
            if let Err(err) = crate::tools::ensure(&self.dsh_home).await {
                self.set_install_progress(&raw_spec, false, err.to_string(), Some(err.to_string()));
                return Err(err);
            }
            let args = plugin_add_args(profile, &resolved_spec, registry.as_deref(), params["saveExact"] == true);
            self.update_install_line(format!("dsh {}", args.join(" ")));
            let mut launch = crate::install::build_dsh_command(&dsh_bin, &self.dsh_home);
            crate::tools::configure(&self.dsh_home, &mut launch)?;
            let mut cmd = Command::from(launch);
            cmd.args(args)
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

            let succeeded = child.wait().await.is_ok_and(|s| s.success());
            if succeeded {
                if let Some(target) = &expected
                    && let Err(code) = verify_installed(&self.dsh_home.join("profiles").join(profile), target)
                {
                    let msg = format!("安装后未能核实插件包 {resolved_spec}（{code}），未请求启用。请检查本机安装结果，配置未自动回滚。");
                    self.set_install_progress(&raw_spec, false, msg.clone(), Some(msg.clone()));
                    return Ok(json!({"application":"failed", "error":{"code":code,"diagnostic":msg}}));
                }
                if let Some(pkg_name) = package_name_of_spec(&resolved_spec)
                    .or_else(|| package_name_of_spec(&raw_spec))
                {
                    self.update_install_line(format!("正在启用 {pkg_name}…"));
                    if let Ok(mut value) = conn
                        .rpc_call(
                            "pluginManager/setBundleEnabled",
                            json!({ "name": pkg_name, "enabled": true }),
                        )
                        .await
                        && value.get("application").and_then(Value::as_str).is_some()
                    {
                        self.diagnose_activation(&pkg_name, &mut value);
                        let error = value.pointer("/error/diagnostic").and_then(Value::as_str).map(str::to_owned);
                        self.set_install_progress(&raw_spec, false, String::new(), error);
                        return Ok(value);
                    }
                }
                self.set_install_progress(&raw_spec, false, String::new(), None);
                return Ok(json!({
                    "application": "restart-required",
                    "restartReason": "plugin-installed"
                }));
            }
            let err_msg = pick_error_message(&out_lines.join("\n"));
            self.set_install_progress(&raw_spec, false, err_msg.clone(), Some(err_msg.clone()));
            return Ok(json!({
                "application": "failed",
                "error": { "code": "install-failed", "diagnostic": err_msg }
            }));
        }

        // Remote fallback when no local DSH binary is present
        self.update_install_line(format!("pluginManager/installBundle {resolved_spec}"));
        let mut args = json!({ "spec": resolved_spec });
        if let Some(expected) = expected {
            args["options"]["expected"] = json!(expected);
        }
        if let Some(registry) = registry {
            args["options"]["registry"] = registry.into();
        }
        match conn
            .rpc_call("pluginManager/installBundle", args)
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

#[test]
fn failed_activation_reports_only_mismatched_resolved_peers() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("node_modules");
    let write = |dir: &Path, name: &str, version: &str, peers: Value| {
        let package = dir.join(name);
        std::fs::create_dir_all(&package).unwrap();
        std::fs::write(package.join("package.json"), json!({
            "name":name,"version":version,"peerDependencies":peers
        }).to_string()).unwrap();
    };
    let error = "SyntaxError: The requested module '@deepseek-ai/dsh-llm' does not provide an export named 'assertNever'";
    let llm = "@deepseek-ai/dsh-llm";
    let consumer = "@deepseek-ai/dsh-sandbox";
    write(&root, "example", "1.0.0", json!({(consumer):"*"}));
    write(&root, consumer, "0.0.1-rc.1", json!({(llm):"^0.0.1-rc.1"}));
    write(&root, llm, "0.3.0-rc.5", json!({}));
    let message = peer_conflict(&root, "example", error).unwrap();
    assert!(message.contains("dsh-sandbox@0.0.1-rc.1"));
    assert!(message.contains("0.3.0-rc.5"));
    assert!(message.ends_with(error));
    assert!(peer_conflict(&root, "example", "unrelated").is_none());
    assert!(peer_conflict(&root, "../example", error).is_none());
    write(&root.join(consumer).join("node_modules"), llm, "0.0.1-rc.1", json!({}));
    assert!(peer_conflict(&root, "example", error).is_none());
}

#[test]
fn plugin_registry_is_one_safe_argument_and_does_not_override_peer_or_build_policy() {
    let registry = cli_registry(&json!("https://EXAMPLE.org:8443/proxy/npm")).unwrap();
    assert_eq!(plugin_add_args("nsh", "pkg@1.0.0", registry.as_deref(), true), [
        "plugin", "--profile", "nsh", "add", "pkg@1.0.0", "--config.auto-install-peers=false",
        "--save-exact", "--registry=https://example.org:8443/proxy/npm/",
    ]);
    assert_eq!(cli_registry(&Value::Null).unwrap(), None);
    for invalid in ["", "ftp://server/", "https://u:secret@example.org", "https://example.org/?key=token",
        "https://example.org/#token", "https://host/ --save-exact", "https://host/&cmd", "https://host/%PATH%"] {
        assert!(cli_registry(&json!(invalid)).is_err());
    }
}

#[test]
fn plugin_identity_only_pins_exact_registry_versions() {
    let expected = json!({"name":"@scope/bundle","version":"2.1.0-rc.2+dev"});
    let params = json!({"expected":expected});
    assert_eq!(json!(expected_package("@scope/bundle@2.1.0-rc.2+dev", &params).unwrap()), expected);
    assert!(expected_package("@scope/bundle@2.1.0", &params).is_err());
    for spec in ["pkg", "@scope/pkg@next", "pkg@^1.0.0", "file:/path@1.0.0", "git@host:org/pkg@1.0.0", "https://host/a.tgz"] {
        assert!(expected_package(spec, &json!({"requestId":"r"})).unwrap().is_none());
        assert!(expected_package(spec, &params).is_err());
    }
    for bad in ["--save-exact", "'--config.auto-install-peers=true'", "a\nb"] {
        assert!(expected_package(bad, &Value::Null).is_err());
    }
}

#[test]
fn plugin_verification_requires_active_direct_bundle_at_reviewed_version() {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path();
    let expected = pinned_package("@scope/pkg@1.0.0").unwrap();
    let pkg = profile.join("node_modules/@scope/pkg");
    std::fs::create_dir_all(&pkg).unwrap();
    let write = |name: &str, version: &str, bundle: Value| {
        std::fs::write(pkg.join("package.json"), json!({"name":name,"version":version,"dsh":{"bundle":bundle}}).to_string()).unwrap();
    };
    write("@scope/pkg", "1.0.0", json!({}));
    assert_eq!(verify_installed(profile, &expected), Err("unexpected-package"));
    std::fs::write(profile.join("package.json"), br#"{"dependencies":{"@scope/pkg":"1.0.0"}}"#).unwrap();
    verify_installed(profile, &expected).unwrap();
    write("other", "1.0.0", json!({}));
    assert_eq!(verify_installed(profile, &expected), Err("unexpected-package"));
    write("@scope/pkg", "2.0.0", json!({}));
    assert_eq!(verify_installed(profile, &expected), Err("unexpected-package"));
    write("@scope/pkg", "1.0.0", Value::Null);
    assert_eq!(verify_installed(profile, &expected), Err("not-bundle"));
}

#[test]
fn plugin_add_uses_runtime_peers_without_changing_build_policy() {
    for spec in ["example@1.0.0", "@scope/plugin@next", "link:C:/local plugin"] {
        assert_eq!(
            plugin_add_args("nsh", spec, None, false),
            ["plugin", "--profile", "nsh", "add", spec, "--config.auto-install-peers=false"]
        );
    }
}

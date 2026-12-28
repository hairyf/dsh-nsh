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
use tokio::time::timeout;

#[path = "../../../plugins/adapt/supermesh/install.rs"]
mod supermesh;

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
    if let Some(v) = crate::install::engine_version(trimmed) {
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

mod range;
mod updates;

async fn read_host(conn: &DshConnection, endpoint: &str, args: Value) -> Result<Value> {
    Ok(timeout(Duration::from_secs(30), conn.rpc_call(endpoint, args)).await??)
}

// Private registries keep their package names and authentication on the Host.
async fn public_registry(conn: &DshConnection, registry: &Value) -> Result<Option<&'static str>> {
    let registry = if registry.is_null() {
        read_host(conn, "pluginManager/registries", json!({})).await?["resolved"].clone()
    } else {
        registry.clone()
    };
    let origin = registry.as_str().unwrap_or_default().trim_end_matches('/');
    Ok([
        "https://registry.npmjs.org",
        "https://registry.npmmirror.com",
    ]
    .into_iter()
    .find(|&url| origin == url))
}

fn host_engine(items: &[Value]) -> Option<String> {
    items
        .iter()
        .find(|b| b["name"] == "@deepseek-ai/dsh-base" && b["availability"] == "installation")
        .and_then(|b| b["version"].as_str())
        .map(str::to_owned)
}

fn satisfies_npm_range(version: &Version, range: &str) -> Option<bool> {
    Some(range::matches(&range::parse_range(range)?, version))
}

pub(crate) fn compatible(manifest: &Value, version: &str) -> Option<bool> {
    manifest_compatible(manifest, &parse_runtime_version(version)?)
}

fn is_deprecated(manifest: &Value) -> bool {
    manifest
        .get("deprecated")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty())
}

// Mirrors dsh-app-boot/plugin-compatibility.ts. An explicit engine range
// supersedes all peers, and every DSH peer must otherwise match.
fn manifest_compatible(manifest: &Value, runtime: &Version) -> Option<bool> {
    if !manifest.is_object() || manifest.get("engines").is_some_and(|v| !v.is_object()) {
        return None;
    }
    if let Some(engine) = manifest.pointer("/engines/dsh") {
        return satisfies_npm_range(runtime, engine.as_str()?);
    }
    let Some(peers) = manifest.get("peerDependencies") else {
        return Some(true);
    };
    for (name, peer) in peers.as_object()? {
        let range = peer.as_str()?;
        if is_dsh_package(name)
            && !matches!(range, "workspace:^" | "workspace:~" | "workspace:*")
            && !satisfies_npm_range(runtime, range)?
        {
            return Some(false);
        }
    }
    Some(true)
}

fn select_compatible_version(packument: &Value, name: &str, runtime: &Version) -> Option<Version> {
    packument["versions"]
        .as_object()?
        .iter()
        .filter(|(raw, manifest)| {
            manifest["name"] == name
                && manifest["version"] == raw.as_str()
                && manifest["dsh"]["bundle"].is_object()
                && !is_deprecated(manifest)
                && manifest_compatible(manifest, runtime) == Some(true)
        })
        .filter_map(|(raw, _)| Version::parse(raw).ok())
        .max_by(Version::cmp_precedence)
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

pub(crate) fn installed_package(root: &Path, base: &Path, name: &str) -> Option<(PathBuf, Value)> {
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
    (registry_name(name) && Version::parse(version).is_ok())
        .then_some(ExpectedPackage { name, version })
}

fn registry_name(name: &str) -> bool {
    let valid_part = |part: &str| {
        let alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
        part.bytes().next().is_some_and(alnum)
            && part.bytes().all(|b| alnum(b) || b"._~-".contains(&b))
    };
    let valid = if let Some(scoped) = name.strip_prefix('@') {
        scoped
            .split_once('/')
            .is_some_and(|(scope, package)| valid_part(scope) && valid_part(package))
    } else {
        valid_part(name)
    };
    name.len() <= 214 && valid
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

pub(super) fn verify_inspection(params: &Value, result: &Value) -> Result<()> {
    let spec = super::require_str(params, "spec")?;
    if let Some(expected) = expected_package(&spec, params)? {
        ensure!(
            result["kind"] == "registry"
                && result["name"] == expected.name
                && result["version"] == expected.version
                && result["bundle"] == true,
            "plugins/unexpected-package"
        );
    }
    Ok(())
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

    pub(super) async fn resolve_compatible_spec(
        &self,
        conn: &DshConnection,
        spec: &str,
        registry: &Value,
        remote: bool,
    ) -> Result<String> {
        // Keep tags, ranges, exact versions, paths and Git specs under Host control.
        if !registry_name(spec) {
            return Ok(spec.to_owned());
        }
        let Some(origin) = public_registry(conn, registry).await? else {
            return Ok(spec.to_owned());
        };
        let engine = if remote {
            let rows = read_host(
                conn,
                "pluginManager/listBundles",
                json!({"options":{"names":["@deepseek-ai/dsh-base"]}}),
            )
            .await?;
            rows.as_array().and_then(|items| host_engine(items))
        } else {
            self.runtime.status().dsh_version
        };
        let runtime = engine
            .as_deref()
            .and_then(parse_runtime_version)
            .ok_or_else(|| anyhow!("plugins/unknown-engine"))?;
        // The abbreviated npm packument omits dsh.bundle, so read full manifests.
        let response = crate::environment::client(&self.dsh_home, reqwest::Client::builder())
            .timeout(INSPECT_TIMEOUT)
            .user_agent("dsh-nsh")
            .build()?
            .get(format!("{origin}/{}", encode_registry_name(spec)))
            .send()
            .await
            .map_err(|_| anyhow!("plugins/registry-unavailable"))?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            // Preserve the Host's fallback registry and package-not-found handling.
            return Ok(spec.to_owned());
        }
        let packument = response
            .error_for_status()
            .map_err(|_| anyhow!("plugins/registry-unavailable"))?
            .json::<Value>()
            .await
            .map_err(|_| anyhow!("plugins/registry-unavailable"))?;
        let version = select_compatible_version(&packument, spec, &runtime)
            .ok_or_else(|| anyhow!("plugins/no-compatible-version"))?;
        Ok(format!("{spec}@{version}"))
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
        self.install_plugin(conn, profile, params, None).await
    }

    async fn install_plugin(
        &self,
        conn: &DshConnection,
        profile: &str,
        params: &Value,
        updating: Option<&Value>,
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

        expected_package(&raw_spec, params)?;
        let registry = cli_registry(&params["registry"])?;
        self.set_install_progress(&raw_spec, true, "正在解析兼容版本…".to_owned(), None);

        let spec = unquote(&raw_spec);
        let resolved_spec = match self
            .resolve_compatible_spec(conn, spec, &params["registry"], false)
            .await
        {
            Ok(s) if is_local_spec(&s) => normalize_local_spec(&s),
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

        let expected = pinned_package(&resolved_spec);
        let binary = self.local_dsh_bin();
        ensure!(
            updating.is_none() || binary.is_some(),
            "plugins/runtime-unavailable"
        );
        if let Some(dsh_bin) = binary {
            let pnpm = crate::tools::ensure(&self.dsh_home)
                .await
                .inspect_err(|err| {
                    self.set_install_progress(
                        &raw_spec,
                        false,
                        err.to_string(),
                        Some(err.to_string()),
                    );
                })?;
            if let Some(bundle) = updating {
                let status = self.runtime.status();
                ensure!(
                    status.connected
                        && status.profile == profile
                        && self.active_gateway.lock().unwrap().is_none()
                        && status.dsh_version.as_deref() == params["engine"].as_str(),
                    "plugins/stale-update"
                );
                let original = ExpectedPackage {
                    name: bundle["name"].as_str().unwrap_or_default(),
                    version: bundle["version"].as_str().unwrap_or_default(),
                };
                verify_installed(&self.dsh_home.join("profiles").join(profile), &original)
                    .map_err(|_| anyhow!("plugins/stale-update"))?;
            }
            let mut args = plugin_add_args(
                profile,
                &resolved_spec,
                registry.as_deref(),
                params["saveExact"] == true,
            );
            supermesh::configure_install(
                &mut args,
                &resolved_spec,
                &self.dsh_home.join("profiles").join(profile),
                pnpm.as_ref(),
            );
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
                if let Some(bundle) = updating {
                    // The DSH CLI retains the selection for existing dependencies.
                    // Never enable a disabled bundle as a side effect of updating.
                    self.set_install_progress(&raw_spec, false, String::new(), None);
                    return Ok(if bundle["enabled"] == true {
                        json!({"application":"restart-required", "restartReason":"plugin-updated"})
                    } else {
                        json!({"application":"applied"})
                    });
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
fn installation_selects_the_highest_compatible_bundle_and_verifies_the_inspection() {
    let runtime = parse_runtime_version("0.3.0rc2").unwrap();
    let bundle = |version: &str| {
        json!({"name":"pkg","version":version,"dsh":{"bundle":{}},
            "peerDependencies":{"@deepseek-ai/dsh-llm":">=0.2.2-rc.5"}})
    };
    let mut registry = json!({"versions":{},"dist-tags":{"latest":"1.2.0"}});
    for version in [
        "1.0.0",
        "1.1.0-alpha.9",
        "1.1.0-alpha.10",
        "1.2.0",
        "1.3.0",
        "1.4.0",
    ] {
        registry["versions"][version] = bundle(version);
    }
    registry["versions"]["1.2.0"]["engines"] = json!({"dsh":"^0.4.0-rc.1"});
    registry["versions"]["1.3.0"]["deprecated"] = json!("retired");
    registry["versions"]["1.4.0"]["dsh"] = Value::Null;
    let selected = select_compatible_version(&registry, "pkg", &runtime).unwrap();
    assert_eq!(selected.to_string(), "1.1.0-alpha.10");
    assert!(select_compatible_version(&registry, "other", &runtime).is_none());
    let old = parse_runtime_version("0.2.2-rc.4").unwrap();
    assert!(select_compatible_version(&registry, "pkg", &old).is_none());

    let params = json!({"spec":format!("pkg@{selected}")});
    let mut inspection =
        json!({"name":"pkg","kind":"registry","bundle":true,"version":selected.to_string()});
    verify_inspection(&params, &inspection).unwrap();
    inspection["version"] = json!("1.2.0");
    assert!(verify_inspection(&params, &inspection).is_err());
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

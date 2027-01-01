//! Per-home engine settings. Never mutate the server process environment.
use anyhow::{Context, Result, ensure};
use reqwest::{ClientBuilder, Proxy};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

pub(crate) const OFFICIAL: &str = "https://registry.npmjs.org";
pub(crate) const MIRROR: &str = "https://registry.npmmirror.com";

#[derive(Debug, Default, Copy, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum InstallSource {
    #[default]
    Auto,
    Npm,
    Npmmirror,
    Custom,
}

fn mainland(locale: &str) -> bool {
    let region = locale.split('.').next().unwrap_or("");
    region
        .split(['-', '_'])
        .any(|s| s.eq_ignore_ascii_case("CN"))
        || region.eq_ignore_ascii_case("zh-Hans")
}

// Do not use the application's display language to choose a network route.
pub(crate) fn prefer_mirror() -> bool {
    if let Ok(zone) = std::env::var("TZ") {
        return matches!(
            zone.as_str(),
            "Asia/Shanghai" | "Asia/Chongqing" | "Asia/Urumqi" | "PRC"
        );
    }
    sys_locale::get_locales()
        .next()
        .is_some_and(|locale| mainland(&locale))
}

fn source_url(value: &Value) -> Result<String> {
    let raw = value.as_str().unwrap_or("").trim().trim_end_matches('/');
    let url = url::Url::parse(raw)
        .ok()
        .context("Expected an HTTPS source")?;
    ensure!(
        url.scheme() == "https"
            && url.has_host()
            && url.port() != Some(0)
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && !raw.contains(['@', '\\', '%', '"', '<', '>', '|', '&', '^', '!'])
            && !raw.chars().any(|c| c.is_control() || c.is_whitespace()),
        "Invalid download source"
    );
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    pub proxy: String,
    pub memory_mb: Option<u32>,
    pub mode: String,
    pub commands: std::collections::BTreeMap<String, bool>,
    pub install_source: InstallSource,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub registry: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub node_mirror: String,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            proxy: String::new(),
            memory_mb: None,
            mode: "auto".into(),
            commands: Default::default(),
            install_source: InstallSource::Auto,
            registry: String::new(),
            node_mirror: String::new(),
        }
    }
}

fn path(home: &Path) -> PathBuf {
    home.join("dsh-runtimes").join("environment.json")
}

fn proxy_url(value: &Value) -> Result<String> {
    let raw = value.as_str().context("proxy must be a string")?.trim();
    if raw.is_empty() {
        return Ok(String::new());
    }
    let authority = raw
        .split_once("://")
        .context("Expected HTTP(S) proxy URL")?
        .1;
    ensure!(
        !authority
            .trim_end_matches('/')
            .contains(['/', '@', '\\', '?', '#'])
            && !raw.chars().any(|c| c.is_control() || c.is_whitespace()),
        "Proxy must not contain credentials, paths, queries or fragments"
    );
    let url = url::Url::parse(raw).context("Invalid proxy URL")?;
    ensure!(
        matches!(url.scheme(), "http" | "https") && url.has_host() && url.port() != Some(0),
        "Expected HTTP(S) proxy with a valid host and port"
    );
    Ok(url.origin().ascii_serialization())
}

impl Preferences {
    pub(crate) fn automatic_mirror(&self) -> bool {
        self.install_source == InstallSource::Auto && prefer_mirror()
    }

    pub(crate) fn source_label(&self) -> &'static str {
        match self.install_source {
            InstallSource::Npm => "npm",
            InstallSource::Npmmirror => "npmmirror",
            InstallSource::Custom => "custom",
            InstallSource::Auto => "configured",
        }
    }

    // Only the automatic mode may fall back across origins. The final digest
    // is pinned in the binary, independently of either server's metadata.
    pub(crate) fn tool_sources(&self) -> Vec<InstallSource> {
        match self.install_source {
            InstallSource::Auto if prefer_mirror() => {
                vec![InstallSource::Npmmirror, InstallSource::Npm]
            }
            InstallSource::Auto => vec![InstallSource::Npm, InstallSource::Npmmirror],
            source => vec![source],
        }
    }

    pub(crate) fn registry(&self) -> &str {
        match self.install_source {
            InstallSource::Custom => &self.registry,
            InstallSource::Npmmirror => MIRROR,
            _ => OFFICIAL,
        }
    }

    pub(crate) fn configure(&self, cmd: &mut Command) {
        // Keep inherited registry credentials out of arguments and UI state.
        if self.install_source != InstallSource::Auto {
            cmd.arg(format!("--registry={}", self.registry()));
        }
    }

    pub(crate) fn managed(&self, name: &str) -> bool {
        self.mode == "managed" || self.commands.get(name) == Some(&true)
    }

    fn update(mut self, params: &Value) -> Result<Self> {
        ensure!(params.is_object(), "Expected environment settings");
        if let Some(source) = params.get("installSource") {
            self.install_source =
                serde_json::from_value(source.clone()).context("Invalid DSH download source")?;
        }
        if let Some(value) = params.get("registry") {
            self.registry = source_url(value)?;
        }
        if let Some(value) = params.get("nodeMirror") {
            self.node_mirror = source_url(value)?;
        }
        ensure!(
            self.install_source != InstallSource::Custom
                || (!self.registry.is_empty() && !self.node_mirror.is_empty()),
            "Both download sources are required"
        );
        if let Some(proxy) = params.get("proxy") {
            self.proxy = proxy_url(proxy)?;
        }
        if let Some(memory) = params.get("memoryMb") {
            self.memory_mb = if memory.is_null() {
                None
            } else {
                let mb = memory
                    .as_u64()
                    .filter(|n| (256..=65536).contains(n))
                    .context("memoryMb must be an integer from 256 to 65536 or null")?;
                Some(mb as u32)
            };
        }
        if let Some(mode) = params.get("mode") {
            self.mode = mode
                .as_str()
                .filter(|m| matches!(*m, "auto" | "managed"))
                .context("mode must be auto or managed")?
                .to_owned();
        }
        if let Some(commands) = params.get("commands") {
            for (key, enabled) in commands.as_object().context("Expected command switches")? {
                ensure!(
                    matches!(key.as_str(), "DSH" | "Node.js" | "npm" | "pnpm"),
                    "Unknown command"
                );
                self.commands.insert(
                    key.clone(),
                    enabled.as_bool().context("Expected a switch value")?,
                );
            }
        }
        Ok(self)
    }
}

pub fn load(home: &Path) -> Preferences {
    fs::read(path(home))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .and_then(|value| Preferences::default().update(&value).ok())
        .unwrap_or_default()
}

#[cfg(test)]
pub fn save(home: &Path, params: Value) -> Result<()> {
    let prefs = load(home).update(&params)?;
    crate::store::write_atomic(&path(home), &serde_json::to_vec_pretty(&prefs)?, true)
}

pub async fn apply(home: &Path, params: Value) -> Result<()> {
    let path = path(home);
    fs::create_dir_all(path.parent().unwrap())?;
    let lock = fs::File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(path.with_extension("lock"))?;
    fs2::FileExt::try_lock_exclusive(&lock).context("Environment settings are being updated")?;
    let prefs = load(home).update(&params)?;
    if params.get("mode").is_some() || params.get("commands").is_some() {
        crate::tools::prepare_selection(home, &prefs, &params).await?;
    }
    crate::store::write_atomic(&path, &serde_json::to_vec_pretty(&prefs)?, true)
}

pub async fn test_proxy(params: Value, source: Preferences) -> Result<Value> {
    let proxy = proxy_url(&params["proxy"])?;
    ensure!(!proxy.is_empty(), "A proxy URL is required");
    let response = reqwest::Client::builder()
        .proxy(Proxy::all(proxy)?)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()?
        .get(format!("{}/-/ping", source.registry()))
        .send()
        .await
        .context("Could not reach the npm registry via proxy")?;
    ensure!(
        response.status().is_success(),
        "npm registry returned {}",
        response.status()
    );
    Ok(json!({"ok": true}))
}

pub fn client(home: &Path, builder: ClientBuilder) -> ClientBuilder {
    let proxy = load(home).proxy;
    if !proxy.is_empty()
        && let Ok(proxy) = Proxy::all(proxy)
    {
        return builder.proxy(proxy);
    }
    builder
}

pub(crate) fn node_options(cmd: &Command) -> std::ffi::OsString {
    match cmd.get_envs().find(|(key, _)| *key == "NODE_OPTIONS") {
        Some((_, value)) => value.map(ToOwned::to_owned),
        None => std::env::var_os("NODE_OPTIONS"),
    }
    .unwrap_or_default()
}

pub fn configure(home: &Path, cmd: &mut Command) {
    let prefs = load(home);
    if !prefs.proxy.is_empty() {
        for key in ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"] {
            cmd.env(key, &prefs.proxy);
        }
        cmd.env("NODE_USE_ENV_PROXY", "1");
    }
    if let Some(mb) = prefs.memory_mb {
        // Keep quoted arguments intact. Node takes the last singleton flag.
        let mut options = node_options(cmd);
        if !options.is_empty() {
            options.push(" ");
        }
        options.push(format!("--max-old-space-size={mb}"));
        cmd.env("NODE_OPTIONS", options);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn install_source_is_local_persistent_and_allowlisted() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let home = dir.path();
        let service = crate::service::DshNshService::new(home.into(), "nsh".into(), 0)?;
        let mut inherited = Command::new("npm");
        load(home).configure(&mut inherited);
        assert_eq!(inherited.get_args().count(), 0);
        for (value, registry) in [("npmmirror", MIRROR), ("npm", OFFICIAL)] {
            service
                .dispatch("runtime/environmentSource", json!({"installSource": value}))
                .await?;
            apply(home, json!({"memoryMb": 512})).await?;
            let source = load(home);
            assert_eq!(source.registry(), registry);
            let mut cmd = Command::new("npm");
            source.configure(&mut cmd);
            assert!(
                cmd.get_args()
                    .any(|arg| arg == std::ffi::OsStr::new(&format!("--registry={registry}")))
            );
        }
        assert!(
            service
                .dispatch(
                    "runtime/environmentSource",
                    json!({"installSource": "https://untrusted.invalid"})
                )
                .await
                .is_err()
        );
        assert_eq!(load(home).install_source, InstallSource::Npm);
        Ok(())
    }

    #[test]
    fn region_and_validated_custom_sources_are_local_and_sticky() -> Result<()> {
        assert!(mainland("zh-Hans-CN"));
        assert!(mainland("zh_CN.UTF-8"));
        assert!(!mainland("zh-Hant-TW"));
        let tmp = tempfile::tempdir()?;
        let home = tmp.path();
        save(
            home,
            json!({"installSource":"custom", "registry":"https://example.org/npm/", "nodeMirror":"https://example.org/node"}),
        )?;
        let source = load(home);
        assert_eq!(source.registry(), "https://example.org/npm");
        assert_eq!(source.tool_sources(), [InstallSource::Custom]);
        let mut cmd = Command::new("npm");
        source.configure(&mut cmd);
        assert!(
            cmd.get_args()
                .any(|arg| arg == "--registry=https://example.org/npm")
        );
        for url in [
            "http://plain.test",
            "https://user:secret@host",
            "https://host?token=secret",
            "https://host/#private",
            "https://host/&cmd",
        ] {
            let err = save(home, json!({"registry":url})).unwrap_err();
            assert!(!err.to_string().contains(url));
            assert_eq!(load(home), source);
        }
        save(home, json!({"installSource":"npm"}))?;
        assert_eq!(load(home).tool_sources(), [InstallSource::Npm]);
        save(home, json!({"installSource":"custom"}))?;
        assert_eq!(load(home), source);
        Ok(())
    }

    #[test]
    fn updates_preserve_unspecified_settings_and_allow_reset() -> Result<()> {
        let home = tempfile::tempdir()?;
        let home = home.path();
        assert_eq!(load(home), Preferences::default());
        save(
            home,
            json!({"proxy":" https://proxy.example:8080/ ", "mode":"managed"}),
        )?;
        save(home, json!({"memoryMb":4096}))?;
        let prefs = load(home);
        assert_eq!(prefs.proxy, "https://proxy.example:8080");
        assert_eq!(prefs.mode, "managed");
        assert_eq!(prefs.memory_mb, Some(4096));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(path(home))?.permissions().mode() & 0o077, 0);
        }
        save(home, json!({"proxy":"", "memoryMb":null, "mode":"auto"}))?;
        assert_eq!(load(home), Preferences::default());
        Ok(())
    }

    #[test]
    fn invalid_updates_do_not_overwrite_preferences() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let home = dir.path();
        save(home, json!({"memoryMb":512}))?;
        for value in [
            json!(-1),
            json!(255),
            json!(65537),
            json!(512.5),
            json!("512"),
        ] {
            assert!(save(home, json!({"memoryMb":value})).is_err());
        }
        assert!(save(home, json!({"mode":"custom"})).is_err());
        assert_eq!(load(home).memory_mb, Some(512));
        fs::write(path(home), br#"{"proxy":"http://user:pass@host"}"#)?;
        assert_eq!(load(home), Preferences::default());
        Ok(())
    }

    #[tokio::test]
    async fn proxy_test_rejects_invalid_input_before_network_access() {
        for proxy in [
            "",
            "proxy:80",
            "socks5://host",
            "http://user:pass@host",
            "https://host/path",
            "https://host?key=secret",
            "http://host:0",
        ] {
            assert!(
                test_proxy(json!({"proxy":proxy}), Preferences::default())
                    .await
                    .is_err()
            );
        }
    }

    #[test]
    fn configures_child_without_losing_node_arguments() -> Result<()> {
        let home = tempfile::tempdir()?;
        save(
            home.path(),
            json!({"proxy":"http://localhost:8080", "memoryMb":2048}),
        )?;
        let mut cmd = Command::new("node");
        cmd.env("NODE_OPTIONS", r#"--require "a b""#);
        configure(home.path(), &mut cmd);
        let env = |name: &str| {
            cmd.get_envs()
                .find(|(key, _)| *key == name)
                .unwrap()
                .1
                .unwrap()
                .to_str()
                .unwrap()
        };
        assert_eq!(
            env("NODE_OPTIONS"),
            r#"--require "a b" --max-old-space-size=2048"#
        );
        assert_eq!(env("HTTPS_PROXY"), "http://localhost:8080");
        assert_eq!(env("NODE_USE_ENV_PROXY"), "1");
        Ok(())
    }
}

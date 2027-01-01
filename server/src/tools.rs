//! Selection is local to the child process. Never change the user's PATH.
use crate::{environment, install, managed_pnpm, toolchain, types::RuntimeStatus};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    env,
    path::{Path, PathBuf},
    process::Command,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

fn probe(mut cmd: Command) -> Option<String> {
    // pnpm reads the nearest packageManager and refuses even --version in a Bun project.
    let output = cmd
        .current_dir(env::temp_dir())
        .arg("--version")
        .env("COREPACK_ENABLE_NETWORK", "0")
        .env("COREPACK_ENABLE_PROJECT_SPEC", "0")
        .output()
        .ok()?;
    let value = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    (output.status.success() && !value.is_empty()).then_some(value)
}

fn private_node(home: &Path) -> PathBuf {
    toolchain::bin_dir(home).join(if cfg!(windows) { "node.exe" } else { "node" })
}

fn private_npm(home: &Path) -> PathBuf {
    toolchain::bin_dir(home).join(if cfg!(windows) {
        "node_modules/npm/bin/npm-cli.js"
    } else {
        "../lib/node_modules/npm/bin/npm-cli.js"
    })
}

fn compatible(name: &str, v: &str) -> bool {
    match name {
        "Node.js" => install::node_version_supported(v),
        "pnpm" | "npm" => semver::Version::parse(v).is_ok_and(|v| v.major >= 10),
        _ => false,
    }
}

fn command_name(name: &str) -> &str {
    match name {
        "Node.js" => "node",
        "DSH" => "dsh",
        _ => name,
    }
}

// Startup, package installation and child PATH construction share the same short
// probe window. Opening Environment explicitly refreshes version-manager shims.
type ProbeCache = HashMap<PathBuf, (Instant, Option<String>)>;
static PROBES: LazyLock<Mutex<ProbeCache>> = LazyLock::new(Default::default);

pub(crate) fn system_version(path: &Path, cmd: Command) -> Option<String> {
    if let Some((when, version)) = PROBES.lock().unwrap().get(path)
        && when.elapsed() < Duration::from_secs(30)
    {
        return version.clone();
    }
    let version = probe(cmd);
    PROBES
        .lock()
        .unwrap()
        .insert(path.to_owned(), (Instant::now(), version.clone()));
    version
}

fn find_compatible(
    name: &str,
    mut paths: impl Iterator<Item = PathBuf>,
) -> Option<(PathBuf, String)> {
    paths.find_map(|path| {
        let version = system_version(&path, install::background_command(&path))?;
        compatible(name, &version).then_some((path, version))
    })
}

fn system(home: &Path, name: &str) -> Option<(PathBuf, String)> {
    let paths = which::which_all_global(command_name(name)).ok()?;
    let private = home.join("dsh-runtimes");
    find_compatible(
        name,
        paths.filter(|path| path.is_absolute() && !path.starts_with(&private)),
    )
}

fn selected_system(
    home: &Path,
    prefs: &environment::Preferences,
    name: &str,
) -> Option<(PathBuf, String)> {
    if !toolchain::available() || !prefs.managed(name) {
        system(home, name)
    } else {
        None
    }
}

fn selected_node(home: &Path, prefs: &environment::Preferences) -> PathBuf {
    selected_system(home, prefs, "Node.js").map_or_else(|| private_node(home), |(path, _)| path)
}

pub fn node(home: &Path) -> PathBuf {
    selected_node(home, &environment::load(home))
}

pub async fn ensure_node(home: &Path) -> Result<()> {
    if selected_system(home, &environment::load(home), "Node.js").is_none() {
        toolchain::ensure(home).await?;
    }
    Ok(())
}

// Return the selected pnpm version so installs can use version-specific flags.
pub async fn ensure(home: &Path) -> Result<Option<semver::Version>> {
    ensure_with_progress(home, &|_, _, _| {}, &|_| {}).await
}

pub(crate) async fn ensure_with_progress(
    home: &Path,
    progress: &impl Fn(&str, u8, &str),
    transfer: &impl Fn(crate::types::DownloadTransfer),
) -> Result<Option<semver::Version>> {
    let prefs = environment::load(home);
    if toolchain::available()
        && (selected_system(home, &prefs, "Node.js").is_none()
            || selected_system(home, &prefs, "npm").is_none())
    {
        toolchain::ensure_reporting(home, progress, transfer).await?;
    }
    if let Some((_, v)) = selected_system(home, &prefs, "pnpm") {
        return Ok(Some(semver::Version::parse(&v)?));
    }
    if !toolchain::available() {
        return Ok(None);
    }
    managed_pnpm::ensure_reporting(home, progress, transfer).await?;
    Ok(Some(semver::Version::parse(managed_pnpm::VERSION)?))
}

#[cfg(not(target_os = "android"))]
pub(crate) async fn download_archive(
    home: &Path,
    stage: &str,
    client: reqwest::ClientBuilder,
    limit: usize,
    archive: impl Fn(&environment::Preferences) -> String,
    progress: &impl Fn(&str, u8, &str),
    transfer: &impl Fn(crate::types::DownloadTransfer),
) -> Result<Vec<u8>> {
    let client = environment::client(home, client)
        .https_only(true)
        .connect_timeout(std::time::Duration::from_secs(12))
        .build()?;
    let mut prefs = environment::load(home);
    let mut sources = prefs.tool_sources().into_iter().peekable();
    while let Some(source) = sources.next() {
        prefs.install_source = source;
        let label = if stage == "tools-node" && source == environment::InstallSource::Npm {
            "node"
        } else {
            prefs.source_label()
        };
        progress(stage, 0, label);
        let result = crate::install::download_with_progress(
            &client,
            &archive(&prefs),
            limit,
            &|percent, data| {
                progress(stage, percent, label);
                transfer(data);
            },
        )
        .await;
        match result {
            Ok(bytes) => return Ok(bytes),
            Err(_) if sources.peek().is_some() => continue,
            Err(_) => anyhow::bail!("Could not download {stage} archive"),
        }
    }
    anyhow::bail!("No download source available")
}

fn managed_tool(home: &Path, name: &str) -> PathBuf {
    match name {
        "Node.js" => private_node(home),
        "npm" => private_npm(home),
        "pnpm" => managed_pnpm::bin_dir(home).join("pnpm.mjs"),
        _ => unreachable!(),
    }
}

fn managed_command(home: &Path, name: &str, node: &Path) -> Command {
    let mut cmd = install::runtime_command(node, home);
    if name != "Node.js" {
        cmd.arg(managed_tool(home, name));
    }
    cmd
}

// Saving a switch is the commit point. Install and run the exact executable that
// the new selection will use before changing any preference on disk.
pub(crate) async fn prepare_selection(
    home: &Path,
    prefs: &environment::Preferences,
    params: &Value,
) -> Result<()> {
    let changes =
        |name: &str| params.get("mode").is_some() || params["commands"].get(name).is_some();
    let force = |name: &str| changes(name) && prefs.managed(name);
    let need_dsh = force("DSH")
        && install::explicit_dsh().is_none()
        && install::selected_update(home).is_none();
    if !["Node.js", "npm", "pnpm"].into_iter().any(force) && !need_dsh {
        return Ok(());
    }
    let node = selected_node(home, prefs);
    if node == private_node(home) || force("npm") {
        toolchain::ensure(home).await?;
    }
    if force("pnpm") {
        managed_pnpm::ensure(home).await?;
    }
    for name in ["Node.js", "npm", "pnpm"] {
        if !force(name) {
            continue;
        }
        let v = probe(managed_command(home, name, &node))
            .with_context(|| format!("Could not start managed {name}"))?;
        let ok = match name {
            "Node.js" => v.trim_start_matches('v') == toolchain::VERSION,
            "pnpm" => v == managed_pnpm::VERSION,
            _ => compatible(name, &v),
        };
        ensure!(ok, "Invalid managed {name} version");
    }
    if need_dsh {
        let info = install::ensure_managed_dsh(home).await?;
        ensure!(
            info.version
                .as_deref()
                .is_some_and(install::supported_engine),
            "Invalid managed DSH version"
        );
    }
    Ok(())
}

pub fn pnpm_command(home: &Path) -> Result<Command> {
    let mut cmd = match selected_system(home, &environment::load(home), "pnpm") {
        Some((exe, _)) => install::background_command(exe),
        None => managed_command(home, "pnpm", &node(home)),
    };
    configure(home, &mut cmd)?;
    Ok(cmd)
}

pub async fn npm_command(home: &Path) -> Result<Command> {
    let mut cmd = match selected_system(home, &environment::load(home), "npm") {
        Some((exe, _)) => install::background_command(exe),
        None => {
            toolchain::ensure(home).await?;
            managed_command(home, "npm", &node(home))
        }
    };
    configure(home, &mut cmd)?;
    Ok(cmd)
}

pub fn configure(home: &Path, cmd: &mut Command) -> Result<()> {
    #[cfg(not(target_os = "android"))]
    if let Some(path) = command_path(home, false)? {
        cmd.env("PATH", path);
    }
    environment::configure(home, cmd);
    Ok(())
}

pub async fn report(home: &Path, status: RuntimeStatus) -> Result<Value> {
    PROBES.lock().unwrap().clear();
    report_current(home, status).await
}

pub async fn report_current(home: &Path, status: RuntimeStatus) -> Result<Value> {
    let home = home.to_owned();
    tokio::task::spawn_blocking(move || report_sync(home, status))
        .await
        .map_err(Into::into)
}
fn report_sync(home: PathBuf, status: RuntimeStatus) -> Value {
    let prefs = environment::load(&home);
    let mut rows = vec![];
    let mut add = |name: &str,
                   path: Option<PathBuf>,
                   ver: Option<String>,
                   system_compatible: bool,
                   locked: bool| {
        let source = match &path {
            None => "missing",
            Some(p) if name == "DSH" && install::explicit_dsh().as_ref() == Some(p) => "explicit",
            Some(p) if p.starts_with(home.join("dsh-runtimes")) => "managed",
            _ => "system",
        };
        let ok = ver.as_deref().is_some_and(|v| {
            if name == "DSH" {
                install::supported_engine(v)
            } else {
                compatible(name, v)
            }
        });
        let managed = source == "managed" || (source == "missing" && toolchain::available());
        let can_switch =
            !locked && prefs.mode == "auto" && system_compatible && toolchain::available();
        rows.push(
            json!({"name":name,"path":path,"source":source,"version":ver,"compatible":ok,
            "systemCompatible":system_compatible,"canSwitch":can_switch,"managed":managed}),
        );
    };
    let pinned = install::explicit_dsh().is_some() || install::selected_update(&home).is_some();
    let (system_dsh, system_tools) = std::thread::scope(|scope| {
        let probes = ["Node.js", "npm", "pnpm"].map(|name| {
            let home = &home;
            scope.spawn(move || (name, system(home, name)))
        });
        let dsh = install::system_candidate(&home);
        (dsh, probes.map(|probe| probe.join().unwrap()))
    });
    let compatible_dsh = system_dsh.is_some();
    let selected = install::selected_candidate(&home, prefs.managed("DSH"), || system_dsh);
    let (bin, ver) = if let Some(info) = selected {
        (Some(info.path.into()), info.version)
    } else if status.connected {
        (status.dsh_bin.map(PathBuf::from), status.dsh_version)
    } else {
        (None, None)
    };
    add("DSH", bin, ver, compatible_dsh, pinned);
    let mut selected_node = private_node(&home);
    for (name, sys) in system_tools {
        let has_system = sys.is_some();
        if let Some((path, version)) =
            sys.filter(|_| !prefs.managed(name) || !toolchain::available())
        {
            if name == "Node.js" {
                selected_node = path.clone();
            }
            add(name, Some(path), Some(version), true, false);
        } else {
            let path = managed_tool(&home, name);
            let path = (path.is_file() && (name != "pnpm" || managed_pnpm::installed(&home)))
                .then_some(path);
            let version = path
                .as_ref()
                .and_then(|_| probe(managed_command(&home, name, &selected_node)));
            add(name, path, version, has_system, false);
        }
    }
    let mut report = serde_json::to_value(prefs).expect("environment settings serialize");
    report["appVersion"] = json!(crate::VERSION);
    report["platform"] = json!(format!("{} / {}", env::consts::OS, env::consts::ARCH));
    report["tools"] = json!(rows);
    report
}

pub fn terminal_path(home: &Path, _status: &RuntimeStatus) -> Result<Option<std::ffi::OsString>> {
    command_path(home, true)
}

// Put selected package manager shims ahead of the real Node binary directory.
// The latter can contain a different npm, pnpm or both.
fn command_path(home: &Path, include_dsh: bool) -> Result<Option<std::ffi::OsString>> {
    let prefs = environment::load(home);
    let mut dirs = Vec::new();
    let selected_node = selected_node(home, &prefs);
    let node_override = which::which_global("node").ok().as_ref() != Some(&selected_node);
    for name in ["npm", "pnpm", "DSH", "Node.js"] {
        let cmd = command_name(name);
        let entry = match name {
            "DSH" if !include_dsh => continue,
            "DSH" => {
                let Some(entry) = install::installed_candidate(home) else {
                    continue;
                };
                PathBuf::from(entry.path)
            }
            "Node.js" => selected_node.clone(),
            _ => selected_system(home, &prefs, name)
                .map_or_else(|| managed_tool(home, name), |(path, _)| path),
        };
        if !entry.is_file()
            || (!node_override && which::which_global(cmd).ok().as_ref() == Some(&entry))
        {
            continue;
        }
        if name == "Node.js" && !cfg!(target_os = "android") {
            dirs.push(
                entry
                    .parent()
                    .context("Node binary has no parent directory")?
                    .to_owned(),
            );
            continue;
        }
        let mut args = vec![];
        if matches!(
            entry.extension().and_then(|e| e.to_str()),
            Some("js" | "mjs")
        ) {
            args.push(selected_node.clone());
        }
        args.push(entry);
        let args: Vec<_> = args
            .iter()
            .map(|p| std::path::absolute(p))
            .collect::<std::io::Result<_>>()?;
        // A switch must not rewrite a shim still on an existing terminal's PATH.
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut selection = DefaultHasher::new();
        args.hash(&mut selection);
        #[cfg(target_os = "android")]
        let script = install::android::terminal_script(home, &args);
        #[cfg(target_os = "android")]
        script.hash(&mut selection);
        let dir = home
            .join("dsh-runtimes/terminal")
            .join(cmd)
            .join(format!("{:x}", selection.finish()));
        #[cfg(windows)]
        {
            let mut script = String::from("@echo off\r\n@setlocal DisableDelayedExpansion\r\n");
            let quoted = args
                .iter()
                .map(|p| format!("\"{}\"", p.to_string_lossy().replace('%', "%%")))
                .collect::<Vec<_>>()
                .join(" ");
            script.push_str(&format!("@{quoted} %*\r\n"));
            let shim = dir.join(format!("{cmd}.cmd"));
            if std::fs::read(&shim).as_deref().ok() != Some(script.as_bytes()) {
                crate::store::write_atomic(&shim, script.as_bytes(), true)?;
            }
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            #[cfg(not(target_os = "android"))]
            let quoted = args
                .iter()
                .map(|p| format!("'{}'", p.to_string_lossy().replace('\'', "'\\''")))
                .collect::<Vec<_>>()
                .join(" ");
            let shim = dir.join(cmd);
            #[cfg(not(target_os = "android"))]
            let script = format!("#!/bin/sh\nexec {quoted} \"$@\"\n");
            if std::fs::read(&shim).as_deref().ok() != Some(script.as_bytes()) {
                crate::store::write_atomic(&shim, script.as_bytes(), true)?;
            }
            std::fs::set_permissions(shim, std::fs::Permissions::from_mode(0o700))?;
        }
        dirs.push(dir);
    }
    if dirs.is_empty() {
        return Ok(None);
    }
    dirs.extend(env::split_paths(&env::var_os("PATH").unwrap_or_default()));
    Ok(Some(env::join_paths(dirs)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::DshNshService;

    #[test]
    fn searches_past_incompatible_shims() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let shim = |version: &str| -> Result<PathBuf> {
            let path = temp.path().join(format!("{version}.cmd"));
            #[cfg(windows)]
            std::fs::write(&path, format!("@echo {version}\r\n"))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::write(&path, format!("#!/bin/sh\necho {version}\n"))?;
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))?;
            }
            Ok(path)
        };
        let paths = [shim("v25.9.0")?, shim("v24.24.0")?];
        let found = find_compatible("Node.js", paths.into_iter()).unwrap();
        assert_eq!(found.1, "v24.24.0");
        assert!(find_compatible("pnpm", [shim("9.0.0")?].into_iter()).is_none());
        Ok(())
    }

    #[tokio::test]
    async fn failed_provisioning_preserves_previous_settings() -> Result<()> {
        let home = tempfile::tempdir()?;
        let root = home.path();
        environment::apply(root, json!({"memoryMb":1024})).await?;
        let previous = environment::load(root);
        // Refuse the installation lock before any network request can run.
        let bin = toolchain::bin_dir(root);
        let distribution = if cfg!(windows) {
            bin.as_path()
        } else {
            bin.parent().unwrap()
        };
        let lock = format!(
            "{}.lock",
            distribution.file_name().unwrap().to_string_lossy()
        );
        std::fs::create_dir(distribution.with_file_name(lock))?;
        for change in [
            json!({"mode":"managed"}),
            json!({"commands":{"Node.js":true}}),
        ] {
            assert!(environment::apply(root, change).await.is_err());
            assert_eq!(environment::load(root), previous);
        }
        Ok(())
    }

    #[cfg(windows)]
    #[tokio::test]
    #[ignore = "requires compatible user tools on PATH and access to the pnpm registry"]
    async fn terminal_runs_the_versions_from_environment() -> Result<()> {
        let home = tempfile::tempdir()?;
        let svc = DshNshService::new(home.path().into(), "nsh".into(), 0)?;
        let start = Instant::now();
        let report = svc.dispatch("runtime/environment", json!({})).await?;
        eprintln!("Cold probe: {:?}", start.elapsed());
        let start = Instant::now();
        let path = terminal_path(home.path(), &svc.runtime_status())?
            .unwrap_or_else(|| env::var_os("PATH").unwrap());
        eprintln!("Terminal PATH: {:?}", start.elapsed());
        for tool in report["tools"].as_array().unwrap().iter().skip(1) {
            let name = command_name(tool["name"].as_str().unwrap());
            let output = install::background_command("cmd.exe")
                .current_dir(home.path())
                .env("PATH", &path)
                .args(["/D", "/C", name, "--version"])
                .output()?;
            let version = String::from_utf8(output.stdout)?;
            eprintln!("{name} {} {}", version.trim(), tool["source"]);
            assert!(output.status.success());
            assert_eq!(tool["version"], version.trim());
            assert_eq!(tool["source"], "system");
            assert_eq!(tool["canSwitch"], true);
            assert_eq!(tool["managed"], false);
        }
        let change = |managed: bool| {
            svc.dispatch(
                "runtime/environmentSave",
                json!({"commands":{"pnpm":managed}}),
            )
        };
        let managed = change(true).await?;
        assert_eq!(managed["tools"][3]["version"], managed_pnpm::VERSION);
        assert_eq!(managed["tools"][3]["source"], "managed");
        let private_path = terminal_path(home.path(), &svc.runtime_status())?.unwrap();
        let auto = change(false).await?;
        assert_eq!(auto["tools"][3], report["tools"][3]);
        let output = install::background_command("cmd.exe")
            .current_dir(home.path())
            .env("PATH", private_path)
            .args(["/D", "/C", "pnpm", "--version"])
            .output()?;
        assert!(output.status.success());
        assert_eq!(
            String::from_utf8(output.stdout)?.trim(),
            managed_pnpm::VERSION
        );
        Ok(())
    }

    #[test]
    fn command_switches_are_independent_and_private() -> Result<()> {
        let home = tempfile::tempdir()?;
        let root = home.path();
        let bin = private_node(root);
        std::fs::create_dir_all(bin.parent().unwrap())?;
        std::fs::write(bin, b"test")?;
        let parent = env::var_os("PATH");
        environment::save(root, json!({"commands":{"Node.js":true}}))?;
        let path = command_path(root, false)?.unwrap();
        assert!(env::split_paths(&path).any(|dir| dir == toolchain::bin_dir(root)));
        assert_eq!(env::var_os("PATH"), parent);
        assert!(environment::save(root, json!({"commands":{"../invalid":true}})).is_err());
        environment::save(root, json!({"commands":{"Node.js":false}}))?;
        assert!(!environment::load(root).managed("Node.js"));
        Ok(())
    }
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "requires stripped PATH, no global DSH and either network or an embedded bundle"]
    async fn clean_desktop_boot() -> Result<()> {
        let home = tempfile::tempdir()?;
        for name in ["node", "npm", "pnpm", "dsh"] {
            assert!(which::which_global(name).is_err(), "found {name}");
        }
        assert!(install::detect_dsh(home.path()).is_none());
        let svc = DshNshService::new(home.path().into(), "nsh".into(), 0)?;
        let status = svc.ensure_dsh_connected(false).await?;
        assert!(status.connected);
        let info = report(home.path(), status).await?;
        for tool in info["tools"].as_array().unwrap() {
            eprintln!("{} {} {}", tool["name"], tool["source"], tool["version"]);
            assert_eq!(tool["source"], "managed");
            assert_eq!(tool["compatible"], true);
        }
        #[cfg(dsh_offline)]
        crate::offline::check_boot(home.path(), &info)?;
        svc.stop_dsh().await?;
        assert!(svc.ensure_dsh_connected(false).await?.connected);
        svc.stop_dsh().await?;
        Ok(())
    }
}

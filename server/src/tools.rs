//! Selection is local to the child process. Never change the user's PATH.
use crate::{environment, install, managed_pnpm, toolchain, types::RuntimeStatus};
use anyhow::Result;
use serde_json::{Value, json};
use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
};

fn version(path: &Path) -> Option<String> {
    let output = install::background_command(path)
        .arg("--version")
        .env("COREPACK_ENABLE_NETWORK", "0")
        .output()
        .ok()?;
    let value = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    (output.status.success() && !value.is_empty()).then_some(value)
}
fn private_node(home: &Path) -> PathBuf {
    toolchain::bin_dir(home).join(if cfg!(windows) { "node.exe" } else { "node" })
}
fn system(name: &str) -> Option<PathBuf> {
    which::which(name).ok().or_else(|| {
        if cfg!(windows) {
            which::which(format!("{name}.cmd")).ok()
        } else {
            None
        }
    })
}
fn compatible(name: &str, v: &str) -> bool {
    match name {
        "node" => install::node_version_supported(v),
        "pnpm" => semver::Version::parse(v).is_ok_and(|v| v.major >= 10),
        "npm" => semver::Version::parse(v).is_ok_and(|v| v.major >= 10),
        _ => true,
    }
}
fn usable(name: &str) -> Option<PathBuf> {
    system(name).filter(|p| version(p).is_some_and(|v| compatible(name, &v)))
}
fn auto(home: &Path) -> bool {
    environment::load(home).mode == "auto"
}
pub fn node(home: &Path) -> PathBuf {
    if auto(home)
        && let Some(p) = usable("node")
    {
        return p;
    }
    private_node(home)
}
pub async fn ensure_node(home: &Path) -> Result<()> {
    if auto(home) && usable("node").is_some() {
        return Ok(());
    }
    toolchain::ensure(home).await?;
    Ok(())
}
// Return the selected pnpm version so installs can use version-specific flags.
pub async fn ensure(home: &Path) -> Result<Option<semver::Version>> {
    let managed = toolchain::available();
    let use_system = !managed || auto(home);
    if managed && (!use_system || usable("node").is_none() || usable("npm").is_none()) {
        toolchain::ensure(home).await?;
    }
    if use_system
        && let Some(path) = system("pnpm")
        && let Some(v) = version(&path)
        && compatible("pnpm", &v)
    {
        return Ok(Some(semver::Version::parse(&v)?));
    }
    if !managed {
        return Ok(None);
    }
    managed_pnpm::ensure(home).await?;
    Ok(Some(semver::Version::parse(managed_pnpm::VERSION)?))
}
fn private_npm(home: &Path) -> PathBuf {
    toolchain::bin_dir(home).join(if cfg!(windows) {
        "node_modules/npm/bin/npm-cli.js"
    } else {
        "../lib/node_modules/npm/bin/npm-cli.js"
    })
}
// Windows pnpm 12 and 11 share a store. Keep hydration and the DSH CLI
// on the bundled version when it is already available for this profile.
pub fn prefer_profile_pnpm(home: &Path) -> bool {
    cfg!(windows) && managed_pnpm::installed(home)
}

pub fn pnpm_command(home: &Path) -> Result<Command> {
    let mut cmd = if !prefer_profile_pnpm(home)
        && (auto(home) || !toolchain::available())
        && let Some(exe) = usable("pnpm")
    {
        install::background_command(exe)
    } else {
        let mut cmd = install::runtime_command(&node(home), home);
        cmd.arg(managed_pnpm::bin_dir(home).join("pnpm.mjs"));
        cmd
    };
    configure(home, &mut cmd)?;
    Ok(cmd)
}

pub async fn npm_command(home: &Path) -> Result<Command> {
    let mut cmd = if auto(home)
        && usable("node").is_some()
        && let Some(exe) = usable("npm")
    {
        install::background_command(exe)
    } else {
        toolchain::ensure(home).await?;
        let mut c = install::runtime_command(&private_node(home), home);
        c.arg(private_npm(home));
        c
    };
    configure(home, &mut cmd)?;
    Ok(cmd)
}

pub fn configure(home: &Path, cmd: &mut Command) -> Result<()> {
    configure_path(home, cmd, false)
}

pub fn configure_plugin(home: &Path, cmd: &mut Command) -> Result<()> {
    configure_path(home, cmd, prefer_profile_pnpm(home))
}

fn configure_path(home: &Path, cmd: &mut Command, use_managed_pnpm: bool) -> Result<()> {
    let private = !auto(home);
    let mut paths = Vec::new();
    if private
        || use_managed_pnpm
        || system("pnpm").is_none()
        || (managed_pnpm::bin_dir(home).exists() && usable("pnpm").is_none())
    {
        paths.push(managed_pnpm::bin_dir(home));
    }
    if private || (private_node(home).exists() && usable("node").is_none()) {
        #[cfg(target_os = "android")]
        paths.push(toolchain::bin_dir(home).with_file_name("android-bin"));
        #[cfg(not(target_os = "android"))]
        paths.push(toolchain::bin_dir(home));
    }
    paths.extend(env::split_paths(&env::var_os("PATH").unwrap_or_default()));
    cmd.env("PATH", env::join_paths(paths)?);
    environment::configure(home, cmd);
    Ok(())
}

pub async fn report(home: &Path, status: RuntimeStatus) -> Result<Value> {
    let home = home.to_owned();
    tokio::task::spawn_blocking(move || report_sync(home, status))
        .await
        .map_err(Into::into)
}
fn report_sync(home: PathBuf, status: RuntimeStatus) -> Value {
    let prefs = environment::load(&home);
    let mut rows = vec![];
    let mut add = |name: &str, path: Option<PathBuf>, ver: Option<String>, compatible: bool| {
        let source = match &path {
            None => "missing",
            Some(p)
                if name == "DSH" && env::var_os("DSH_BIN").is_some_and(|s| Path::new(&s) == p) =>
            {
                "explicit"
            }
            Some(p) if p.starts_with(home.join("dsh-runtimes")) => "managed",
            _ => "system",
        };
        rows.push(
            json!({"name":name,"path":path,"source":source,"version":ver,"compatible":compatible}),
        );
    };
    let (bin, ver) = if status.connected {
        (status.dsh_bin.map(PathBuf::from), status.dsh_version)
    } else if let Some(info) = install::installed_candidate(&home) {
        (Some(info.path.into()), info.version)
    } else {
        (None, None)
    };
    let supported = ver.as_deref().is_some_and(install::supported_engine);
    add("DSH", bin, ver, supported);
    let selected_node = node(&home);
    for (key, name, private) in [
        ("node", "Node.js", private_node(&home)),
        ("npm", "npm", private_npm(&home)),
        (
            "pnpm",
            "pnpm",
            managed_pnpm::bin_dir(&home).join("pnpm.mjs"),
        ),
    ] {
        let sys = if prefs.mode == "auto" {
            system(key)
        } else {
            None
        };
        let sysv = sys.as_deref().and_then(version);
        if private.is_file() && !sysv.as_deref().is_some_and(|v| compatible(key, v)) {
            let mut command = install::runtime_command(&selected_node, &home);
            if key != "node" {
                command.arg(&private);
            }
            let ver = command
                .arg("--version")
                .output()
                .ok()
                .filter(|o| o.status.success())
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned());
            let ok = ver.as_deref().is_some_and(|v| compatible(key, v));
            add(name, Some(private), ver, ok);
        } else {
            let ok = sysv.as_deref().is_some_and(|v| compatible(key, v));
            add(name, sys, sysv, ok);
        }
    }
    json!({"appVersion":crate::VERSION,"platform":format!("{} / {}",env::consts::OS,env::consts::ARCH),"tools":rows,"commands":prefs.commands,"mode":prefs.mode,"proxy":prefs.proxy,"memoryMb":prefs.memory_mb})
}

// Separate PATH entries keep the Node and npm switches independent even when
// both executables ship in the same distribution. Existing shells keep theirs.
pub fn terminal_path(home: &Path, status: &RuntimeStatus) -> Result<Option<std::ffi::OsString>> {
    let prefs = environment::load(home);
    let mut dirs = Vec::new();
    for (name, enabled) in prefs.commands {
        if !enabled {
            continue;
        }
        let (cmd, entry) = match name.as_str() {
            "DSH" => {
                let Some(entry) = status.dsh_bin.as_deref().map(PathBuf::from) else {
                    continue;
                };
                if !entry.starts_with(home.join("dsh-runtimes")) {
                    continue;
                }
                ("dsh", entry)
            }
            "Node.js" => ("node", private_node(home)),
            "npm" => ("npm", private_npm(home)),
            "pnpm" => ("pnpm", managed_pnpm::bin_dir(home).join("pnpm.mjs")),
            _ => continue,
        };
        if !entry.is_file() || (cmd != "dsh" && prefs.mode == "auto" && usable(cmd).is_some()) {
            continue;
        }
        let mut args = vec![];
        if matches!(
            entry.extension().and_then(|e| e.to_str()),
            Some("js" | "mjs")
        ) {
            args.push(node(home));
        }
        args.push(entry);
        let dir = home.join("dsh-runtimes/terminal").join(cmd);
        let args: Vec<_> = args
            .iter()
            .map(|p| std::path::absolute(p))
            .collect::<std::io::Result<_>>()?;
        #[cfg(windows)]
        {
            let mut script = String::from("@echo off\r\n@setlocal DisableDelayedExpansion\r\n");
            let quoted = args
                .iter()
                .map(|p| format!("\"{}\"", p.to_string_lossy().replace('%', "%%")))
                .collect::<Vec<_>>()
                .join(" ");
            script.push_str(&format!("@{quoted} %*\r\n"));
            crate::store::write_atomic(&dir.join(format!("{cmd}.cmd")), script.as_bytes(), true)?;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let quoted = args
                .iter()
                .map(|p| format!("'{}'", p.to_string_lossy().replace('\'', "'\\''")))
                .collect::<Vec<_>>()
                .join(" ");
            let shim = dir.join(cmd);
            crate::store::write_atomic(
                &shim,
                format!("#!/bin/sh\nexec {quoted} \"$@\"\n").as_bytes(),
                true,
            )?;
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
    fn command_switches_are_independent_and_private() -> Result<()> {
        let home = tempfile::tempdir()?;
        let root = home.path();
        let service = DshNshService::new(root.to_owned(), "nsh".into(), 0)?;
        let status = service.runtime_status();
        let bin = private_node(root);
        std::fs::create_dir_all(bin.parent().unwrap())?;
        std::fs::write(bin, b"test")?;
        let parent = env::var_os("PATH");
        assert!(terminal_path(root, &status)?.is_none());
        environment::save(root, json!({"mode":"managed", "commands":{"Node.js":true}}))?;
        let path = terminal_path(root, &status)?.unwrap();
        let first = env::split_paths(&path).next().unwrap();
        assert_eq!(first, root.join("dsh-runtimes/terminal/node"));
        assert!(
            first
                .join(if cfg!(windows) { "node.cmd" } else { "node" })
                .exists()
        );
        assert_eq!(env::var_os("PATH"), parent);
        assert!(environment::save(root, json!({"commands":{"../invalid":true}})).is_err());
        environment::save(root, json!({"commands":{"Node.js":false}}))?;
        assert!(terminal_path(root, &status)?.is_none());
        Ok(())
    }
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "requires stripped PATH, no global DSH and either network or an embedded bundle"]
    async fn clean_desktop_boot() -> Result<()> {
        let home = tempfile::tempdir()?;
        for name in ["node", "npm", "pnpm", "dsh"] {
            assert!(system(name).is_none(), "found {name}");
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

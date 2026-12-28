//! Optional Host companions supplied by native adapters. Only newly launched hosts receive the overlay.
use anyhow::{Context, Result};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::process::Command;

#[path = "forge/profile.rs"]
mod forge;

pub(super) async fn migrate_profile(profile: &Path) -> Result<()> {
    forge::migrate_default(profile).await
}

struct Companion {
    id: &'static str,
    module: &'static [u8],
    assets: &'static [u8],
    wheel_version: Option<&'static str>,
    preload: Option<&'static [u8]>,
}

const COMPANIONS: &[Companion] = &[
    #[cfg(all(windows, target_arch = "x86_64"))]
    Companion {
        id: "nsh-cua-animations",
        module: include_bytes!("cua-animations/native/index.mjs"),
        assets: include_bytes!("cua-animations/native/win32-x64.zip"),
        wheel_version: None,
        preload: None,
    },
    #[cfg(all(windows, target_arch = "x86_64"))]
    Companion {
        id: "nsh-cua-windows",
        module: include_bytes!("cua-animations/native/wheel.mjs"),
        assets: include_bytes!("cua-animations/native/win-x64-0.3.0-rc.2.zip"),
        wheel_version: Some("0.3.0-rc.2"),
        preload: Some(include_bytes!("cua-animations/native/wheel.cjs")),
    },
];

fn install(path: &Path, data: &[u8]) -> Result<()> {
    if fs::read(path).is_ok_and(|old| old == data) {
        return Ok(());
    }
    crate::store::write_atomic(path, data, true)
}

impl Companion {
    fn supports(&self, cmd: &Command, version: Option<&str>) -> bool {
        let Some(required) = self.wheel_version else {
            return true;
        };
        version.map(|v| v.trim_start_matches('v')) == Some(required)
            && crate::install::current_platform_target()
                .is_some_and(|target| Path::new(cmd.get_program()).ends_with(target.binary_name))
    }

    fn prepare(&self, root: &Path) -> Result<PathBuf> {
        // Keep upgraded binaries separate from any executables still mapped by another host.
        let version = Sha256::new()
            .chain_update(self.module)
            .chain_update(self.assets)
            .chain_update(self.preload.unwrap_or_default())
            .finalize();
        let dir = std::path::absolute(root.join(self.id).join(format!("{version:x}")))?;
        let mut archive = zip::ZipArchive::new(Cursor::new(self.assets))?;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i)?;
            if !entry.is_file() {
                continue;
            }
            let path = dir.join(entry.enclosed_name().context("invalid companion path")?);
            let mut data = Vec::new();
            entry.read_to_end(&mut data)?;
            install(&path, &data)?;
        }
        install(&dir.join("index.mjs"), self.module)?;
        if let Some(preload) = self.preload {
            install(&dir.join("preload.cjs"), preload)?;
        }
        let patch = dir.join("cordis.patch.yml");
        let overlay = format!(
            "- insert:\n    - id: {}\n      name: './index.mjs'\n",
            self.id
        );
        install(&patch, overlay.as_bytes())?;
        Ok(patch)
    }
}

pub(super) fn configure(
    cmd: &mut Command,
    home: &Path,
    profile: &str,
    safe: bool,
    version: Option<&str>,
) {
    if safe {
        return;
    }
    let root = home.join("profiles").join(profile).join(".nsh");
    for companion in COMPANIONS {
        if !companion.supports(cmd, version) {
            continue;
        }
        match companion.prepare(&root) {
            Ok(patch) => {
                if companion.preload.is_some() {
                    let path = patch.with_file_name("preload.cjs");
                    let mut options =
                        match cmd.get_envs().find(|(key, _)| *key == "NODE_OPTIONS") {
                            Some((_, value)) => value.map(ToOwned::to_owned),
                            None => std::env::var_os("NODE_OPTIONS"),
                        }
                        .unwrap_or_default();
                    if !options.is_empty() {
                        options.push(" ");
                    }
                    let path = path.to_string_lossy().replace('\\', "/");
                    options.push(format!(r#"--require="{path}""#));
                    cmd.env("NODE_OPTIONS", options);
                }
                cmd.arg("--patch").arg(patch);
            }
            Err(err) => eprintln!("[dsh-nsh] skipping {}: {err:#}", companion.id),
        }
    }
}

#[cfg(all(test, windows, target_arch = "x86_64"))]
mod tests {
    use super::*;

    #[test]
    fn companions_follow_launch_mode_and_repair_stale_files() -> Result<()> {
        let home = tempfile::tempdir()?;
        let program = crate::install::current_platform_target()
            .unwrap()
            .binary_name;
        let version = Some("0.3.0-rc.2");
        let mut cmd = Command::new(program);
        configure(&mut cmd, home.path(), "nsh-safe", true, version);
        assert_eq!(cmd.get_args().count(), 0);
        assert_eq!(cmd.get_envs().count(), 0);
        assert!(!home.path().join("profiles").exists());
        let profile = home.path().join("profiles/nsh");
        fs::create_dir_all(&profile)?;
        let user_patch = profile.join("cordis.patch.yml");
        fs::write(&user_patch, "[]")?;
        for _ in 0..2 {
            let mut cmd = Command::new(program);
            cmd.env("NODE_OPTIONS", r#"--require "a b""#);
            configure(&mut cmd, home.path(), "nsh", false, version);
            let mut args = cmd.get_args();
            for companion in COMPANIONS {
                assert_eq!(args.next().unwrap(), "--patch");
                let patch = Path::new(args.next().unwrap());
                assert!(patch.starts_with(profile.join(".nsh")));
                assert!(fs::read_to_string(patch)?.contains(companion.id));
                let dir = patch.parent().unwrap();
                assert_eq!(fs::read(dir.join("index.mjs"))?, companion.module);
                if let Some(preload) = companion.preload {
                    let path = dir.join("preload.cjs");
                    assert_eq!(fs::read(&path)?, preload);
                    let path = path.to_string_lossy().replace('\\', "/");
                    let options = cmd.get_envs().next().unwrap().1.unwrap();
                    assert_eq!(
                        options,
                        format!(r#"--require "a b" --require="{path}""#).as_str()
                    );
                }
                let mut archive = zip::ZipArchive::new(Cursor::new(companion.assets))?;
                for i in 0..archive.len() {
                    let mut entry = archive.by_index(i)?;
                    let path = dir.join(entry.enclosed_name().unwrap());
                    let mut data = Vec::new();
                    entry.read_to_end(&mut data)?;
                    assert_eq!(fs::read(&path)?, data);
                    fs::write(path, "stale")?;
                }
            }
            assert!(args.next().is_none());
            assert_eq!(fs::read_to_string(&user_patch)?, "[]");
        }
        Ok(())
    }

    #[test]
    fn wheel_overlays_are_limited_to_the_matching_release() -> Result<()> {
        let home = tempfile::tempdir()?;
        let wheel = crate::install::current_platform_target()
            .unwrap()
            .binary_name;
        for (program, version) in [
            (wheel, Some("0.4.0-rc.1")),
            (wheel, None),
            ("node.exe", Some("0.3.0-rc.2")),
        ] {
            let mut cmd = Command::new(program);
            configure(&mut cmd, home.path(), "web", false, version);
            assert_eq!(cmd.get_args().count(), 2);
            assert_eq!(cmd.get_envs().count(), 0);
        }
        Ok(())
    }
}

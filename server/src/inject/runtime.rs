//! Optional Host companions supplied by native adapters. Only newly launched hosts receive the overlay.
use super::registry::COMPANIONS;
use anyhow::{Context, Result};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::process::Command;

pub(super) struct Companion {
    pub(super) id: &'static str,
    pub(super) module: &'static [u8],
    pub(super) assets: &'static [u8],
    pub(super) wheel_version: Option<&'static str>,
    pub(super) preload: Option<&'static [u8]>,
}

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

pub(crate) fn configure(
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

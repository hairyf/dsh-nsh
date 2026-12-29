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
}

fn install(path: &Path, data: &[u8]) -> Result<()> {
    if fs::read(path).is_ok_and(|old| old == data) {
        return Ok(());
    }
    crate::store::write_atomic(path, data, true)
}

impl Companion {
    fn prepare(&self, root: &Path) -> Result<PathBuf> {
        // Keep upgraded binaries separate from any executables still mapped by another host.
        let version = Sha256::new()
            .chain_update(self.module)
            .chain_update(self.assets)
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
        let patch = dir.join("cordis.patch.yml");
        let overlay = format!(
            "- insert:\n    - id: {}\n      name: './index.mjs'\n",
            self.id
        );
        install(&patch, overlay.as_bytes())?;
        Ok(patch)
    }
}

pub(crate) fn configure(cmd: &mut Command, home: &Path, profile: &str, safe: bool) {
    if safe {
        return;
    }
    let root = home.join("profiles").join(profile).join(".nsh");
    for companion in COMPANIONS {
        match companion.prepare(&root) {
            Ok(patch) => {
                cmd.arg("--patch").arg(patch);
            }
            Err(err) => eprintln!("[dsh-nsh] skipping {}: {err:#}", companion.id),
        }
    }
}

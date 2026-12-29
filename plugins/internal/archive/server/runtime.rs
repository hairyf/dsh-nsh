use crate::store::write_atomic;
use anyhow::Result;
use std::{path::Path, process::Command};

const PATCH: &str = "- insert:\n    - id: nsh-archive\n      name: './archive.mjs'\n";

pub(super) fn configure(cmd: &mut Command, home: &Path, profile: &str, safe: bool) -> Result<()> {
    if safe {
        return Ok(());
    }
    let dir = std::path::absolute(home.join("profiles").join(profile).join(".nsh/archive"))?;
    let patch = dir.join("cordis.patch.yml");
    write_atomic(
        &dir.join("archive.mjs"),
        include_bytes!("archive.mjs"),
        true,
    )?;
    write_atomic(&patch, PATCH.as_bytes(), true)?;
    cmd.arg("--patch").arg(patch);
    Ok(())
}

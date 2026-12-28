use crate::store::write_atomic;
use anyhow::Result;
use std::{path::Path, process::Command};

const PATCH: &str = "- insert:\n    - id: nsh-rewind\n      name: './rewind.mjs'\n";

pub(crate) fn configure(cmd: &mut Command, home: &Path, profile: &str, safe: bool) -> Result<()> {
    if safe {
        return Ok(());
    }
    let dir = std::path::absolute(home.join("profiles").join(profile).join(".nsh/rewind"))?;
    let patch = dir.join("cordis.patch.yml");
    write_atomic(&dir.join("rewind.mjs"), include_bytes!("rewind.mjs"), true)?;
    write_atomic(
        &dir.join("rewind-files.mjs"),
        include_bytes!("rewind-files.mjs"),
        true,
    )?;
    write_atomic(&patch, PATCH.as_bytes(), true)?;
    cmd.arg("--patch").arg(patch);
    Ok(())
}

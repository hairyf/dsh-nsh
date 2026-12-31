use crate::store::write_atomic;
use anyhow::Result;
use std::{path::Path, process::Command};

const PATCH: &str = "- insert:\n    - id: nsh-exec-host-ops\n      name: './ops.mjs'\n";

pub(super) fn configure(cmd: &mut Command, home: &Path, profile: &str, safe: bool) -> Result<()> {
    if safe {
        return Ok(());
    }
    let dir = std::path::absolute(
        home.join("profiles")
            .join(profile)
            .join(".nsh/exec-host-ops"),
    )?;
    let patch = dir.join("cordis.patch.yml");
    write_atomic(&dir.join("ops.mjs"), include_bytes!("ops.mjs"), true)?;
    write_atomic(&patch, PATCH.as_bytes(), true)?;
    cmd.arg("--patch").arg(patch);
    Ok(())
}

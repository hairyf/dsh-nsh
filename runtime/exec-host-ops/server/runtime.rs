use crate::store::write_atomic;
use anyhow::Result;
use std::{path::Path, process::Command};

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
    let projects = std::path::absolute(home.join("dsh-nsh/ssh-projects"))?;
    let config = format!(
        "- insert:\n    - id: nsh-exec-host-ops\n      name: './ops.mjs'\n      config:\n        projects: {}\n",
        serde_json::to_string(&projects)?
    );
    write_atomic(&patch, config.as_bytes(), true)?;
    cmd.arg("--patch").arg(patch);
    Ok(())
}

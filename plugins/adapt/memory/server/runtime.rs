use crate::store::write_atomic;
use anyhow::Result;
use std::{path::Path, process::Command};

pub(super) fn configure(cmd: &mut Command, home: &Path, profile: &str, safe: bool) -> Result<()> {
    if safe {
        return Ok(());
    }
    let dir = std::path::absolute(home.join("profiles").join(profile).join(".nsh/memory"))?;
    let files: &[(&str, &[u8])] = &[
        ("index.mjs", include_bytes!("index.mjs")),
        ("store.mjs", include_bytes!("store.mjs")),
        ("analysis.mjs", include_bytes!("analysis.mjs")),
        ("service.mjs", include_bytes!("service.mjs")),
        ("models.mjs", include_bytes!("models.mjs")),
        ("bot.mjs", include_bytes!("../../bot/server/memory.mjs")),
        ("cordis.patch.yml", b"- insert:
    - id: nsh-memory
      name: './index.mjs'
"),
    ];
    for (file, bytes) in files {
        write_atomic(&dir.join(file), bytes, true)?;
    }
    cmd.arg("--patch").arg(dir.join("cordis.patch.yml"));
    Ok(())
}

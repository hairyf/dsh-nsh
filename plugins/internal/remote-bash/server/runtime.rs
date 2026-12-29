#[cfg(windows)]
use crate::store::write_atomic;
use anyhow::Result;
use std::{path::Path, process::Command};

// The Windows profile normally registers only PowerShell. DSH's Bash
// tool dispatches through the selected POSIX execution host.
#[cfg(windows)]
pub(super) fn configure(cmd: &mut Command, home: &Path, profile: &str, safe: bool) -> Result<()> {
    if safe {
        return Ok(());
    }
    let dir = std::path::absolute(
        home.join("profiles")
            .join(profile)
            .join(".nsh/remote-bash"),
    )?;
    let module = dir.join("remote-bash.cjs");
    let patch = dir.join("cordis.patch.yml");
    write_atomic(&module, include_bytes!("remote-bash.cjs"), true)?;
    let config = format!(
        r#"- insert:
    - id: nsh-remote-bash
      name: {}
      config:
        path: !!js process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-tool-bash')
"#,
        serde_json::to_string(&module.to_string_lossy().replace('\\', "/"))?
    );
    write_atomic(&patch, config.as_bytes(), true)?;
    cmd.arg("--patch").arg(patch);
    Ok(())
}

#[cfg(not(windows))]
pub(super) fn configure(
    _cmd: &mut Command,
    _home: &Path,
    _profile: &str,
    _safe: bool,
) -> Result<()> {
    Ok(())
}

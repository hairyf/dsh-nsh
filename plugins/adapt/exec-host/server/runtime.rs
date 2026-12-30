//! Use DSH's own execution host, session selection and tool routing. The
//! user's SSH config and profile patch are read-only to this integration.
use anyhow::Result;
#[path = "local.rs"]
pub(crate) mod local_workspaces;
use std::{
    path::{Path, PathBuf},
    process::Command,
};

pub(crate) fn hosts_file(home: &Path, profile: &str) -> Result<PathBuf> {
    Ok(std::path::absolute(
        home.join("profiles")
            .join(profile)
            .join(".nsh/ssh-hosts/hosts.conf"),
    )?)
}

pub(crate) fn enabled(home: &Path, profile: &str) -> bool {
    // The standard NSH profile includes DSH's execution-host bundle, which
    // already registers ~/.ssh/config, the session RPCs and tool routing.
    // Respect custom profiles which have deliberately omitted the bundle.
    let manifest = home.join("profiles").join(profile).join("package.json");
    std::fs::read(manifest)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .is_some_and(|pkg| {
            pkg["dsh"]["profile"]["bundles"]
                .as_array()
                .is_some_and(|bundles| {
                    bundles
                        .iter()
                        .any(|b| b == "@deepseek-ai/dsh-client-ui-exec-host")
                })
        })
}

pub(super) fn configure(cmd: &mut Command, home: &Path, profile: &str, safe: bool) -> Result<bool> {
    if safe || !enabled(home, profile) {
        return Ok(false);
    }
    let file = hosts_file(home, profile)?;
    if !file.try_exists()? {
        crate::store::write_atomic(&file, b"", true)?;
    }
    let mux = file.with_file_name("mux.conf");
    if !mux.try_exists()? {
        crate::store::write_atomic(&mux, b"", true)?;
    }
    let wrapper = file.with_file_name("ssh-wrapper.cjs");
    crate::store::write_atomic(&wrapper, include_bytes!("ssh-wrapper.cjs"), true)?;
    let patch = file.with_file_name("cordis.patch.yml");
    crate::store::write_atomic(
        &file.with_file_name("local-hosts.mjs"),
        include_bytes!("local-hosts.mjs"),
        true,
    )?;
    let config = format!(
        r#"- insert:
    - id: nsh-local-hosts
      name: './local-hosts.mjs'
    - id: nsh-exec-hosts
      name: '@deepseek-ai/dsh-exec-host-ssh-config'
      config:
        file: {}
        handlePrefix: 'nsh-'
        debounceMs: 100
    - id: nsh-password-hosts
      name: '@deepseek-ai/dsh-exec-host-ssh-config'
      config:
        file: {}
        handlePrefix: 'nsh-mux-'
        debounceMs: 100
        ssh:
          ssh: {}
"#,
        serde_json::to_string(&file)?,
        serde_json::to_string(&mux)?,
        serde_json::to_string(&[crate::tools::node(home), wrapper])?
    );
    crate::store::write_atomic(&patch, config.as_bytes(), true)?;
    cmd.arg("--patch").arg(patch);
    Ok(true)
}

#[test]
fn overlay_does_not_override_profile_or_saved_hosts() -> Result<()> {
    let home = tempfile::tempdir()?;
    let mut cmd = Command::new("dsh");
    configure(&mut cmd, home.path(), "nsh-safe", true)?;
    assert_eq!(cmd.get_args().count(), 0);
    assert!(!home.path().join("profiles").exists());
    configure(&mut cmd, home.path(), "custom", false)?;
    assert_eq!(cmd.get_args().count(), 0);
    crate::runtime::ensure_nsh_profile_dir(home.path(), "nsh", false)?;
    let file = hosts_file(home.path(), "nsh")?;
    configure(&mut cmd, home.path(), "nsh", false)?;
    assert_eq!(std::fs::read(&file)?, b"");
    std::fs::write(&file, b"Host fixture\n")?;
    configure(&mut cmd, home.path(), "nsh", false)?;
    assert_eq!(std::fs::read(&file)?, b"Host fixture\n");
    assert_eq!(
        std::fs::read(home.path().join("profiles/nsh/cordis.patch.yml"))?,
        b"[]\n"
    );
    Ok(())
}

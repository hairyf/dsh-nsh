//! Package the local plugin with the host without changing user patches.
use anyhow::Result;
use std::{path::Path, process::Command};

const MODULES: &[(&str, &[u8])] = &[
    (
        "quickjs.LICENSE",
        include_bytes!("../../../plugins-internal/browser-agent/quickjs.LICENSE"),
    ),
    (
        "script.mjs",
        include_bytes!("../../../plugins-internal/browser-agent/script.mjs"),
    ),
    (
        "quickjs.cjs",
        include_bytes!("../../../plugins-internal/browser-agent/quickjs.cjs"),
    ),
    (
        "reference.mjs",
        include_bytes!("../../../plugins-internal/browser-agent/reference.mjs"),
    ),
    (
        "delegate.mjs",
        include_bytes!("../../../plugins-internal/browser-agent/delegate.mjs"),
    ),
    (
        "index.mjs",
        include_bytes!("../../../plugins-internal/browser-agent/index.mjs"),
    ),
];
const PATCH: &str = include_str!("../../../plugins-internal/browser-agent/cordis.patch.yml");

pub(super) fn configure(cmd: &mut Command, home: &Path, profile: &str, safe: bool) -> Result<()> {
    if safe {
        return Ok(());
    }
    let dir = home
        .join("profiles")
        .join(profile)
        .join(".nsh/browser-agent");
    let patch = dir.join("cordis.patch.yml");
    // DSH rebases top-level names, but not plugins nested inside preset config.
    let module = std::path::absolute(dir.join("index.mjs"))?;
    let url = url::Url::from_file_path(&module)
        .map_err(|_| anyhow::anyhow!("invalid browser agent module path"))?;
    let overlay = PATCH.replace("'./index.mjs'", &serde_json::to_string(url.as_str())?);
    for &(name, bytes) in MODULES {
        crate::store::write_atomic(&dir.join(name), bytes, true)?;
    }
    crate::store::write_atomic(&patch, overlay.as_bytes(), true)?;
    cmd.arg("--patch").arg(patch);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn overlay_is_launch_only_and_skipped_in_safe_mode() -> Result<()> {
        let home = tempfile::tempdir()?;
        let mut safe = Command::new("dsh");
        configure(&mut safe, home.path(), "nsh-safe", true)?;
        assert_eq!(safe.get_args().count(), 0);
        assert!(!home.path().join("profiles").exists());

        let profile = super::super::ensure_nsh_profile_dir(home.path(), "nsh", false)?;
        let user_patch = profile.join("cordis.patch.yml");
        fs::write(&user_patch, "# custom\n[]\n")?;
        let package = fs::read(profile.join("package.json"))?;
        let plugin = profile.join(".nsh/browser-agent");
        let overlay = plugin.join("cordis.patch.yml");
        let module = plugin.join("index.mjs");
        for _ in 0..2 {
            let mut cmd = Command::new("dsh");
            configure(&mut cmd, home.path(), "nsh", false)?;
            let mut args = cmd.get_args();
            assert_eq!(args.next().unwrap(), "--patch");
            assert_eq!(args.next(), Some(overlay.as_os_str()));
            assert!(args.next().is_none());
            for &(name, bytes) in MODULES {
                assert_eq!(fs::read(plugin.join(name))?, bytes, "{name}");
                fs::write(plugin.join(name), "stale")?;
            }
            let url = url::Url::from_file_path(&module).unwrap();
            assert!(fs::read_to_string(&overlay)?.contains(url.as_str()));
        }
        assert_eq!(fs::read_to_string(user_patch)?, "# custom\n[]\n");
        assert_eq!(fs::read(profile.join("package.json"))?, package);
        Ok(())
    }
}

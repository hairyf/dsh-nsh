//! Register the companion on new hosts only. Registration grants no OAuth consent.
use crate::store::write_atomic;
use anyhow::Result;
use std::{path::Path, process::Command};

const MODULE: &str = include_str!("../../oauth/index.mjs");
// DSH resolves top-level relative plugin names against the overlay directory.
const PATCH: &str = "- insert:\n    - id: nsh-oauth\n      name: './index.mjs'\n";

pub(super) fn configure(cmd: &mut Command, home: &Path, profile: &str, safe: bool) -> Result<()> {
    if safe {
        return Ok(());
    }
    let dir = std::path::absolute(home.join("profiles").join(profile).join(".nsh/oauth"))?;
    let patch = dir.join("cordis.patch.yml");
    write_atomic(&dir.join("index.mjs"), MODULE.as_bytes(), true)?;
    write_atomic(&patch, PATCH.as_bytes(), true)?;
    cmd.arg("--patch").arg(patch);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn companion_is_a_separate_non_safe_launch_overlay() -> Result<()> {
        let home = tempfile::tempdir()?;
        let mut cmd = Command::new("dsh");
        cmd.args(["--patch", "browser.yml"]);
        configure(&mut cmd, home.path(), "nsh-safe", true)?;
        assert!(!home.path().join("profiles").exists());
        assert_eq!(cmd.get_args().count(), 2);

        let profile = home.path().join("profiles/custom");
        fs::create_dir_all(&profile)?;
        let user_patch = profile.join("cordis.patch.yml");
        fs::write(&user_patch, "# custom\n[]\n")?;
        configure(&mut cmd, home.path(), "custom", false)?;
        let dir = profile.join(".nsh/oauth");
        let overlay = dir.join("cordis.patch.yml");
        let mut args = cmd.get_args();
        for expected in ["--patch", "browser.yml", "--patch"] {
            assert_eq!(args.next().unwrap(), expected);
        }
        assert_eq!(args.next().map(Path::new), Some(overlay.as_path()));
        assert!(args.next().is_none());
        assert_eq!(fs::read_to_string(overlay)?, PATCH);
        assert_eq!(fs::read_to_string(dir.join("index.mjs"))?, MODULE);
        assert_eq!(fs::read_to_string(user_patch)?, "# custom\n[]\n");
        assert!(!profile.join("package.json").exists());
        Ok(())
    }
}

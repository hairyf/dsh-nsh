use anyhow::Result;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;

const CREATOR: &[u8] = include_bytes!("../../skills/skill-creator/SKILL.md");

pub(super) fn configure(
    cmd: &mut Command,
    home: &Path,
    source: &str,
    safe_mode: bool,
    inherited: Option<OsString>,
) -> Result<Option<PathBuf>> {
    if let Some(dir) = inherited {
        return Ok(Some(PathBuf::from(dir)).filter(|path| path.is_absolute()));
    }
    if safe_mode || !source.starts_with("managed-") {
        return Ok(None);
    }

    // DSH ranks the bundled directory below project and personal skills.
    let root = std::path::absolute(home.join("dsh-nsh/bundled-skills"))?;
    let manifest = root.join("skill-creator/SKILL.md");
    if std::fs::read(&manifest).as_deref().ok() != Some(CREATOR) {
        crate::store::write_atomic(&manifest, CREATOR, true)?;
    }
    cmd.env("DSH_BUNDLED_SKILL_DIR", &root);
    Ok(Some(root))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn managed_hosts_mount_creator_below_personal_skills() -> Result<()> {
        let home = tempfile::tempdir()?;
        let personal = home.path().join("skills/skill-creator/SKILL.md");
        fs::create_dir_all(personal.parent().unwrap())?;
        fs::write(&personal, "personal")?;
        for source in ["managed-npm", "managed-wheel", "managed-update"] {
            let mut cmd = Command::new("dsh");
            let root = configure(&mut cmd, home.path(), source, false, None)?.unwrap();
            assert!(cmd.get_envs().any(|(name, value)| {
                name == "DSH_BUNDLED_SKILL_DIR" && value == Some(root.as_os_str())
            }));
            assert_eq!(fs::read(root.join("skill-creator/SKILL.md"))?, CREATOR);
        }
        assert_eq!(fs::read_to_string(personal)?, "personal");
        Ok(())
    }

    #[test]
    fn respects_custom_directories_safe_mode_and_external_engines() -> Result<()> {
        let home = tempfile::tempdir()?;
        let mut cmd = Command::new("dsh");
        let custom = home.path().join("custom");
        let inherited = Some(custom.clone().into_os_string());
        assert_eq!(
            configure(&mut cmd, home.path(), "managed-npm", false, inherited)?,
            Some(custom)
        );
        for (source, safe) in [
            ("path", false),
            ("env:DSH_BIN", false),
            ("managed-npm", true),
        ] {
            assert!(configure(&mut cmd, home.path(), source, safe, None)?.is_none());
        }
        assert_eq!(cmd.get_envs().count(), 0);
        assert_eq!(fs::read_dir(home.path())?.count(), 0);
        Ok(())
    }
}

use crate::plugin_guard::ProfileLock;
use crate::runtime::{OFFICIAL_NSH_BUNDLES, profile_manifest};
use crate::store::write_atomic;
use anyhow::Result;
use std::fs;
use std::path::Path;

const FORGE: &str = "@deepseek-ai/dsh-experimental-forge-bundle";
const WORKTREE: &str = "@deepseek-ai/dsh-experimental-tool-worktree";

// Only the original NSH seed enabled both bundles here. DSH appends explicit
// selections at the end and writes a trailing newline, so compare exact bytes.
fn legacy_manifest() -> Result<Vec<u8>> {
    let mut bundles = OFFICIAL_NSH_BUNDLES.to_vec();
    bundles.splice(3..3, [FORGE, WORKTREE]);
    profile_manifest(crate::DEFAULT_PROFILE, &bundles)
}

pub(crate) async fn migrate_default(profile: &Path) -> Result<()> {
    let path = profile.join("package.json");
    let legacy = legacy_manifest()?;
    if !path.symlink_metadata()?.is_file() || fs::read(&path)? != legacy {
        return Ok(());
    }
    let _lock = ProfileLock::acquire(profile).await?;
    if fs::read(&path)? != legacy {
        return Ok(());
    }
    // A component setting or override also indicates an existing choice.
    let patch = fs::read_to_string(profile.join("cordis.patch.yml"))?;
    if patch.contains("forge") || patch.contains("worktree") {
        return Ok(());
    }
    let defaults = profile_manifest(crate::DEFAULT_PROFILE, OFFICIAL_NSH_BUNDLES)?;
    write_atomic(&path, &defaults, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    #[tokio::test]
    async fn only_the_untouched_legacy_selection_is_migrated() -> Result<()> {
        let home = tempfile::tempdir()?;
        let dir =
            crate::runtime::ensure_nsh_profile_dir(home.path(), crate::DEFAULT_PROFILE, false)?;
        let path = dir.join("package.json");
        let patch = dir.join("cordis.patch.yml");
        let fresh = fs::read(&path)?;
        let mut manifest: Value = serde_json::from_slice(&fresh)?;
        let bundles = manifest["dsh"]["profile"]["bundles"]
            .as_array_mut()
            .unwrap();
        assert!(!bundles.contains(&json!(FORGE)) && !bundles.contains(&json!(WORKTREE)));

        let legacy = legacy_manifest()?;
        fs::write(&path, &legacy)?;
        fs::write(&patch, "- id: forge-github\n  disabled: true\n")?;
        migrate_default(&dir).await?;
        assert_eq!(fs::read(&path)?, legacy);

        fs::write(&patch, "- id: ui-cua\n")?;
        migrate_default(&dir).await?;
        assert_eq!(fs::read(&path)?, fresh);
        assert_eq!(fs::read_to_string(&patch)?, "- id: ui-cua\n");

        bundles.push(json!(FORGE));
        let selected = serde_json::to_vec_pretty(&manifest)?;
        fs::write(&path, &selected)?;
        migrate_default(&dir).await?;
        assert_eq!(fs::read(&path)?, selected);
        Ok(())
    }
}

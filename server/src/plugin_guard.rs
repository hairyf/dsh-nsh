//! Check the local profile before DSH loads any user-installed bundle layers.
use crate::service::{compatible, installed_package};
use anyhow::{Context, Result, ensure};
use serde_json::Value;
use std::collections::BTreeSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tokio::time::{Duration, Instant, sleep};

fn read_profile(profile: &Path) -> Result<Value> {
    let path = profile.join("package.json");
    let bytes = fs::read(&path).with_context(|| format!("reading {}", path.display()))?;
    serde_json::from_slice(&bytes).context("invalid DSH profile package.json")
}

// Include disabled direct dependencies so the plugin manager can still offer a compatible update.
fn rejected(profile: &Path, manifest: &Value, version: &str) -> BTreeSet<String> {
    let Ok(modules) = profile.join("node_modules").canonicalize() else {
        return BTreeSet::new();
    };
    let mut names = BTreeSet::new();
    for field in ["dependencies", "optionalDependencies", "devDependencies"] {
        if let Some(deps) = manifest[field].as_object() {
            names.extend(deps.keys().map(String::as_str));
        }
    }
    if let Some(bundles) = manifest["dsh"]["profile"]["bundles"].as_array() {
        names.extend(bundles.iter().filter_map(Value::as_str));
    }
    names
        .into_iter()
        .filter(|name| !matches!(*name, "@deepseek-ai/dsh-base" | "@deepseek-ai/dsh-web-app"))
        .filter_map(|name| {
            let (_, package) = installed_package(&modules, &modules, name)?;
            (package["dsh"]["bundle"].is_object() && compatible(&package, version) == Some(false))
                .then(|| name.to_owned())
        })
        .collect()
}

pub(crate) fn incompatible(profile: &Path, version: &str) -> Result<Vec<String>> {
    let manifest = read_profile(profile)?;
    Ok(rejected(profile, &manifest, version).into_iter().collect())
}

// DSH's dsh-atomic-write uses exclusive creation and a PID record for package.json writers.
pub(crate) struct ProfileLock(PathBuf);

impl ProfileLock {
    pub(crate) async fn acquire(profile: &Path) -> Result<Self> {
        let path = profile.join("package.json.lock");
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            match fs::File::create_new(&path) {
                Ok(mut file) => {
                    let lock = Self(path);
                    writeln!(file, "{}", std::process::id())?;
                    return Ok(lock);
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    ensure!(Instant::now() < deadline, "DSH plugin profile is busy");
                    sleep(Duration::from_millis(100)).await;
                }
                Err(e) => return Err(e.into()),
            }
        }
    }
}

impl Drop for ProfileLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn has_incompatible_bundle(profile: &Path, manifest: &Value, version: &str) -> bool {
    let Some(bundles) = manifest["dsh"]["profile"]["bundles"].as_array() else {
        return false;
    };
    let blocked = rejected(profile, manifest, version);
    bundles
        .iter()
        .filter_map(Value::as_str)
        .any(|name| blocked.contains(name))
}

pub(crate) async fn disable_incompatible(profile: &Path, version: &str) -> Result<()> {
    // A stale writer lock must not block an otherwise healthy profile. When a change
    // is required, re-read the profile and package manifests under DSH's writer lock.
    if !profile.join("node_modules").is_dir()
        || !has_incompatible_bundle(profile, &read_profile(profile)?, version)
    {
        return Ok(());
    }
    let _lock = ProfileLock::acquire(profile).await?;
    let mut manifest = read_profile(profile)?;
    let blocked = rejected(profile, &manifest, version);
    let Some(bundles) = manifest
        .pointer_mut("/dsh/profile/bundles")
        .and_then(Value::as_array_mut)
    else {
        return Ok(());
    };
    let before = bundles.len();
    // Same persisted switch as pluginManager/setBundleEnabled(name, false).
    bundles.retain(|bundle| !bundle.as_str().is_some_and(|name| blocked.contains(name)));
    if before != bundles.len() {
        let path = profile.join("package.json");
        ensure!(
            path.symlink_metadata()?.is_file(),
            "invalid DSH profile manifest"
        );
        let mut bytes = serde_json::to_vec_pretty(&manifest)?;
        bytes.push(b'\n');
        crate::store::write_atomic(&path, &bytes, false)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn disables_only_incompatible_bundles_and_keeps_them_updatable() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let profile = dir.path();
        let path = profile.join("package.json");
        let manifest = json!({
            "dsh": {"profile": {"bundles": ["@deepseek-ai/dsh-base", "@scope/old", "ok", "unknown", "missing"]}},
            "dependencies": {"@scope/old": "1.0.0", "off": "1.0.0", "ok": "1.0.0", "unknown": "1.0.0"},
            "private": true
        });
        fs::write(&path, serde_json::to_vec(&manifest)?)?;
        for (name, range) in [
            ("@scope/old", ">=2.0.0"),
            ("off", "<1.0.0"),
            ("ok", "^1.0.0"),
            ("unknown", "invalid range"),
        ] {
            let dir = profile.join("node_modules").join(name);
            fs::create_dir_all(&dir)?;
            let package = json!({
                "name": name, "version": "1.0.0", "engines": {"dsh": range},
                "dsh": {"bundle": {"patch": "cordis.patch.yml"}}
            });
            fs::write(dir.join("package.json"), serde_json::to_vec(&package)?)?;
        }
        disable_incompatible(profile, "unknown").await?;
        assert_eq!(read_profile(profile)?, manifest);
        disable_incompatible(profile, "1.2.3").await?;
        let mut expected = manifest;
        expected["dsh"]["profile"]["bundles"] =
            json!(["@deepseek-ai/dsh-base", "ok", "unknown", "missing"]);
        assert_eq!(read_profile(profile)?, expected);
        assert_eq!(incompatible(profile, "1.2.3")?, ["@scope/old", "off"]);
        assert!(!profile.join("package.json.lock").exists());
        fs::write(profile.join("package.json.lock"), b"other writer")?;
        disable_incompatible(profile, "1.2.3").await?;
        assert_eq!(read_profile(profile)?, expected);
        assert_eq!(
            fs::read(profile.join("package.json.lock"))?,
            b"other writer"
        );
        Ok(())
    }

    #[tokio::test]
    #[ignore = "launches installed DSH with an incompatible bundle in a disposable profile"]
    async fn installed_host_skips_incompatible_bundle_before_loading() -> Result<()> {
        let home = tempfile::tempdir()?;
        ensure!(
            crate::install::detect_dsh(home.path()).is_some(),
            "requires installed DSH"
        );
        let profile = crate::runtime::ensure_nsh_profile_dir(home.path(), "nsh", false)?;
        let mut manifest = read_profile(&profile)?;
        let name = "dsh-incompatible-test";
        manifest["dependencies"][name] = json!("1.0.0");
        manifest["dsh"]["profile"]["bundles"]
            .as_array_mut()
            .unwrap()
            .push(json!(name));
        fs::write(profile.join("package.json"), serde_json::to_vec(&manifest)?)?;
        let plugin = profile.join("node_modules").join(name);
        fs::create_dir_all(&plugin)?;
        let package = json!({
            "name": name, "version": "1.0.0", "engines": {"dsh": ">=99.0.0"},
            "dsh": {"bundle": {"patch": "cordis.patch.yml"}}
        });
        fs::write(plugin.join("package.json"), serde_json::to_vec(&package)?)?;
        fs::write(plugin.join("cordis.patch.yml"), b"[]\n")?;
        let svc = crate::service::DshNshService::new(home.path().to_owned(), "nsh".into(), 0)?;
        let status = svc.ensure_dsh_connected(false).await?;
        assert!(status.connected);
        let bundles = svc.dispatch("plugins/bundles", json!({})).await?;
        svc.stop_dsh().await?;
        let after = read_profile(&profile)?;
        assert_eq!(after["dependencies"][name], "1.0.0");
        assert!(
            !after["dsh"]["profile"]["bundles"]
                .as_array()
                .unwrap()
                .contains(&json!(name))
        );
        let row = bundles
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["name"] == name)
            .context("disabled bundle missing from inventory")?;
        assert_eq!(row["incompatible"], true);
        assert_eq!(row["installed"], true);
        Ok(())
    }
}

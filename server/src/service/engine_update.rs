//! Native-only, opt-in upgrades of a locally owned DSH. Never replace a user's CLI.
use super::*;
use crate::install::{self, active_file, updates_dir};
use crate::runtime::managed;
use anyhow::{Context, ensure};
use semver::Version;
use std::{fs, process::Stdio, time::Duration};

fn newest_compatible(metadata: &Value, current: &Version, baseline: &Version) -> Option<Version> {
    if !install::same_engine_line(current, baseline) {
        return None;
    }
    metadata["versions"]
        .as_object()?
        .iter()
        .filter(|(_, item)| {
            item.is_object() && item["deprecated"].as_str().is_none_or(str::is_empty)
        })
        .filter_map(|(raw, _)| Version::parse(raw).ok())
        .filter(|version| {
            install::same_engine_line(version, baseline) && version.cmp_precedence(current).is_gt()
        })
        .max_by(Version::cmp_precedence)
}

async fn latest_version(home: &Path, current: &Version) -> Result<Option<Version>> {
    let metadata = crate::environment::client(home, reqwest::Client::builder())
        .timeout(Duration::from_secs(15))
        .build()?
        .get(format!(
            "{}/@deepseek-ai%2fdsh",
            crate::environment::load(home).registry()
        ))
        .header("Accept", "application/vnd.npm.install-v1+json")
        .send()
        .await?
        .error_for_status()?
        .json::<Value>()
        .await?;
    Ok(newest_compatible(&metadata, current, &install::baseline()))
}

struct UpdateLock {
    _current: fs::File,
    legacy: Option<fs::File>,
}

impl UpdateLock {
    fn cleanup(self, home: &Path, entry: &Path, version: &Version) {
        managed::cleanup(home, entry, version);
        // On Windows deletion of a locked file completes only after closing its last handle.
        if let Some(legacy) = self.legacy {
            drop(legacy);
            let _ = fs::remove_dir(updates_dir(home));
        }
    }
}

fn lock_updates(home: &Path) -> Result<UpdateLock> {
    let root = home.join("dsh-nsh");
    fs::create_dir_all(&root)?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(root.join("runtime-update.lock"))?;
    fs2::FileExt::try_lock_exclusive(&lock).context("DSH update already in progress")?;
    let legacy = updates_dir(home);
    let previous = if legacy.try_exists()? {
        ensure!(
            managed::plain_dir(&legacy),
            "Invalid legacy update directory"
        );
        let previous = fs::File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(legacy.join("update.lock"))?;
        fs2::FileExt::try_lock_exclusive(&previous).context("DSH update already in progress")?;
        Some(previous)
    } else {
        None
    };
    Ok(UpdateLock {
        _current: lock,
        legacy: previous,
    })
}

async fn run(command: std::process::Command, seconds: u64) -> Result<String> {
    let output = tokio::time::timeout(
        Duration::from_secs(seconds),
        tokio::process::Command::from(command)
            .kill_on_drop(true)
            .stdin(Stdio::null())
            .output(),
    )
    .await
    .context("DSH update timed out")??;
    ensure!(
        output.status.success(),
        "DSH update command failed ({}): {}",
        output.status,
        String::from_utf8_lossy(&output.stderr)
            .lines()
            .find(|s| s.contains("error"))
            .unwrap_or("check Node.js and npm")
    );
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

impl DshNshService {
    pub(super) fn cleanup_after_start(&self, status: &RuntimeStatus) {
        if !status.connected || !self.runtime.owns_engine(status.dsh_pid) {
            return;
        }
        let (Some(bin), Some(version)) = (
            status.dsh_bin.clone(),
            status
                .dsh_version
                .as_deref()
                .and_then(install::engine_version),
        ) else {
            return;
        };
        let home = self.dsh_home.clone();
        if !Path::new(&bin).starts_with(install::version_dir(&home, &version)) {
            return;
        }
        tokio::task::spawn_blocking(move || {
            if let Ok(lock) = lock_updates(&home) {
                lock.cleanup(&home, Path::new(&bin), &version);
            }
        });
    }

    fn update_stage(&self, stage: &str, percent: u8) {
        self.runtime.logs.record(crate::diagnostics::Event::Stage {
            update: true,
            stage: stage.into(),
        });
        *self.update_progress.lock().unwrap() = json!({"stage":stage,"percent":percent});
    }

    pub(super) async fn use_engine_baseline(&self) -> Result<Value> {
        let _guard = self.lifecycle.try_lock().context("DSH is busy")?;
        let status = self.runtime_status();
        ensure!(
            !status.connected
                && status.engine_mismatch.is_some_and(|m| !m.explicit)
                && self.active_gateway.lock().unwrap().is_none()
                && install::explicit_dsh().is_none(),
            "Check the local DSH version again"
        );
        let _lock = lock_updates(&self.dsh_home)?;
        // Another window may already have installed a compatible update.
        if install::detect_dsh(&self.dsh_home).is_none() {
            crate::store::write_atomic(
                &active_file(&self.dsh_home),
                install::DSH_VERSION.as_bytes(),
                true,
            )?;
        }
        Ok(json!(true))
    }

    pub(super) async fn check_engine_update(&self) -> Result<Value> {
        let status = self.runtime_status();
        let Some(current) = status.dsh_version else {
            return Ok(Value::Null);
        };
        if !status.connected
            || self.active_gateway.lock().unwrap().is_some()
            || !self.runtime.owns_engine(status.dsh_pid)
            || !crate::toolchain::available()
            || std::env::var_os("DSH_BIN").is_some_and(|s| !s.is_empty())
        {
            return Ok(Value::Null);
        }
        let version = install::engine_version(&current).context("Invalid DSH version")?;
        let Some(latest) = latest_version(&self.dsh_home, &version).await? else {
            return Ok(Value::Null);
        };
        Ok(json!({"current": current, "latest": latest.to_string()}))
    }

    pub(super) async fn apply_engine_update(&self, params: Value) -> Result<Value> {
        let lock = lock_updates(&self.dsh_home)?;
        self.update_stage("metadata", 5);
        let before = self.runtime_status();
        let offer = self.check_engine_update().await?;
        ensure!(
            !offer.is_null() && offer == params,
            "DSH version changed; check again"
        );
        let latest = offer["latest"].as_str().unwrap();
        let version = Version::parse(latest)?;
        let active = active_file(&self.dsh_home);
        let previous = match fs::read(&active) {
            Ok(bytes) => Some(bytes),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(e.into()),
        };
        let dir = install::version_dir(&self.dsh_home, &version);
        let root = dir.parent().context("Missing runtime root")?;
        fs::create_dir_all(root)?;
        let staging = tempfile::Builder::new()
            .prefix(".nsh-update-")
            .tempdir_in(root)?;
        let entry = dir.join("npm").join(managed::ENTRY);
        let fresh = !dir.try_exists()?;
        let npm = if fresh {
            staging.path().join("npm")
        } else {
            dir.join("npm")
        };
        if fresh {
            fs::create_dir(&npm)?;
            self.update_stage("download", 20);
            let mut cmd = crate::tools::npm_command(&self.dsh_home).await?;
            cmd.current_dir(&npm).args([
                "install",
                "--prefix",
                ".",
                "--no-audit",
                "--no-fund",
                "--ignore-scripts",
                "--global=false",
            ]);
            crate::environment::load(&self.dsh_home).configure(&mut cmd);
            cmd.arg(format!("{}@{latest}", install::NPM_DSH_PACKAGE));
            run(cmd, 600).await.context("npm install failed")?;
        }
        ensure!(
            (fresh || managed::plain_dir(&dir))
                && managed::npm_version(&npm).as_ref() == Some(&version),
            "Invalid DSH update package or destination already occupied"
        );
        self.update_stage("verify", 75);
        let mut probe = install::build_dsh_command(&npm.join(managed::ENTRY), &self.dsh_home);
        probe.env("DSH_HOME", &self.dsh_home).arg("--version");
        ensure!(
            run(probe, 30).await? == latest,
            "DSH version verification failed"
        );

        // Serialize only the cutover. A manual stop during download must never restart the engine.
        let _guard = self.lifecycle.try_lock().context("DSH is busy")?;
        let status = self.runtime_status();
        ensure!(
            status.connected
                && self.active_gateway.lock().unwrap().is_none()
                && self.runtime.owns_engine(status.dsh_pid)
                && status.dsh_pid == before.dsh_pid
                && status.dsh_version == before.dsh_version
                && status
                    .dsh_version
                    .as_ref()
                    .is_some_and(|v| offer["current"] == *v),
            "DSH changed during download"
        );
        if fresh {
            ensure!(
                !dir.try_exists()?,
                "DSH update destination already occupied"
            );
            fs::rename(staging.path(), &dir)?;
        }
        self.update_stage("stop", 85);
        self.stop_locked().await?;
        let mut selected = false;
        let result: Result<RuntimeStatus> = async {
            crate::store::write_atomic(&active, format!("npm:{latest}").as_bytes(), true)?;
            selected = true;
            self.update_stage("restart", 92);
            let status = self.connect_with_retry_locked(before.safe_mode).await?;
            ensure!(
                status.connected
                    && status.dsh_version.as_deref() == Some(latest)
                    && status.dsh_bin.as_deref().map(Path::new) == Some(entry.as_path()),
                "Updated DSH did not connect"
            );
            Ok(status)
        }
        .await;
        match result {
            Ok(status) => {
                let home = self.dsh_home.clone();
                tokio::task::spawn_blocking(move || {
                    lock.cleanup(&home, &entry, &version);
                });
                self.update_stage("done", 100);
                Ok(serde_json::to_value(status)?)
            }
            Err(err) => {
                self.update_stage("rollback", 95);
                self.stop_locked().await?;
                if selected {
                    match previous {
                        Some(bytes) => crate::store::write_atomic(&active, &bytes, true)?,
                        None => fs::remove_file(&active)?,
                    }
                }
                if fresh {
                    managed::remove_unused(&self.dsh_home, &dir, &version);
                }
                self.connect_with_retry_locked(before.safe_mode)
                    .await
                    .context("DSH recovery failed")?;
                Err(err.context("DSH update failed; reconnected after rollback"))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn npm_fixture(dir: &Path, version: &str) -> Result<PathBuf> {
        let entry = dir.join(managed::ENTRY);
        let lib = entry.parent().unwrap();
        fs::create_dir_all(lib)?;
        fs::write(&entry, "fixture")?;
        fs::write(
            lib.parent().unwrap().join("package.json"),
            json!({"name":install::NPM_DSH_PACKAGE, "version":version}).to_string(),
        )?;
        Ok(entry)
    }

    #[test]
    fn upgrade_history_uses_real_packages_and_ignores_retired_selection() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let home = temp.path();
        let old = Version::parse("0.3.0-rc.5")?;
        let active = active_file(home);
        fs::create_dir_all(active.parent().unwrap())?;
        fs::write(&active, format!("npm:{old}"))?;
        assert_eq!(install::previous_managed_version(home), None);
        let dir = install::version_dir(home, &old).join("npm");
        npm_fixture(&dir, &old.to_string())?;
        assert_eq!(
            install::previous_managed_version(home),
            Some(old.to_string())
        );
        assert!(install::selected_update(home).is_none());
        fs::write(dir.join(".nsh-installing"), "")?;
        assert_eq!(install::previous_managed_version(home), None);
        let id = uuid::Uuid::new_v4().to_string();
        npm_fixture(&updates_dir(home).join(&id), &old.to_string())?;
        fs::write(&active, &id)?;
        assert_eq!(
            install::previous_managed_version(home),
            Some(old.to_string())
        );
        assert!(install::selected_update(home).is_none());
        assert_eq!(fs::read_to_string(active)?, id);
        Ok(())
    }

    #[test]
    fn selection_rolls_back_to_legacy_uuid_and_cleanup_waits_for_cutover() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let home = temp.path();
        let id = uuid::Uuid::new_v4().to_string();
        let old_root = updates_dir(home);
        let old = npm_fixture(&old_root.join(&id), install::DSH_VERSION)?;
        fs::write(old_root.join("active"), &id)?;
        assert_eq!(install::selected_update(home).as_ref(), Some(&old));
        let mut current = install::baseline();
        if current.pre.is_empty() {
            current.patch += 1;
        } else {
            let prefix = current
                .pre
                .as_str()
                .rsplit_once('.')
                .map_or(current.pre.as_str(), |(p, _)| p);
            current.pre = semver::Prerelease::new(&format!("{prefix}.999999"))?;
        }
        let new = npm_fixture(
            &install::version_dir(home, &current).join("npm"),
            &current.to_string(),
        )?;
        let lock = lock_updates(home)?;
        assert!(lock_updates(home).is_err());
        let active = active_file(home);
        fs::write(&active, format!("npm:{current}"))?;
        assert_eq!(install::selected_update(home).as_ref(), Some(&new));
        fs::remove_file(&active)?;
        lock.cleanup(home, &new, &current);
        assert_eq!(install::selected_update(home).as_ref(), Some(&old));
        fs::write(&active, format!("npm:{current}"))?;
        let lease = managed::binary_lease(home, &old)?;
        lock_updates(home)?.cleanup(home, &new, &current);
        assert!(old.exists());
        drop(lease);
        lock_updates(home)?.cleanup(home, &new, &current);
        assert!(!old_root.exists());
        assert!(new.exists());
        Ok(())
    }

    #[test]
    fn connected_baseline_retires_incompatible_updates_and_preserves_consent() -> Result<()> {
        for baseline_marker in [true, false] {
            let temp = tempfile::tempdir()?;
            let home = temp.path();
            let old_root = updates_dir(home);
            let id = uuid::Uuid::new_v4().to_string();
            let old = npm_fixture(&old_root.join(&id), "0.3.0-rc.5")?;
            let marker = if baseline_marker {
                install::DSH_VERSION
            } else {
                &id
            };
            fs::write(old_root.join("active"), marker)?;
            assert!(install::selected_update(home).is_none());
            let new = npm_fixture(
                &install::managed_runtime_dir(home).join("npm"),
                install::DSH_VERSION,
            )?;
            let lease = managed::binary_lease(home, &old)?;
            lock_updates(home)?.cleanup(home, &new, &install::baseline());
            assert!(old.exists());
            drop(lease);
            lock_updates(home)?.cleanup(home, &new, &install::baseline());
            assert!(!old_root.exists());
            assert_eq!(
                install::active_selection(home).as_deref(),
                baseline_marker.then_some(install::DSH_VERSION)
            );
            assert!(new.exists());
        }
        Ok(())
    }

    #[test]
    fn cleanup_only_removes_older_identified_managed_installs() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let home = temp.path();
        let root = home.join("dsh-runtimes");
        let current = Version::parse("0.4.0-rc.2")?;
        let new = npm_fixture(
            &install::version_dir(home, &current).join("npm"),
            "0.4.0-rc.2",
        )?;
        let old = npm_fixture(&root.join("nsh-runtime-0.4.0-rc.1/npm"), "0.4.0-rc.1")?;
        let newer = npm_fixture(&root.join("nsh-runtime-0.4.0-rc.3/npm"), "0.4.0-rc.3")?;
        let mismatch = npm_fixture(&root.join("nsh-runtime-0.1.0/npm"), "0.2.0")?;
        let official = npm_fixture(&root.join("dsh-primary-runtime/npm"), "0.1.0")?;
        let partial = npm_fixture(&root.join("nsh-runtime-0.3.0/npm"), "0.3.0")?;
        fs::write(root.join("nsh-runtime-0.3.0/npm/.nsh-installing"), "")?;
        let lease = managed::binary_lease(home, &old)?;
        lock_updates(home)?.cleanup(home, &new, &current);
        assert!(old.exists());
        drop(lease);
        lock_updates(home)?.cleanup(home, &new, &current);
        assert!(!old.exists());
        for retained in [new, newer, mismatch, official, partial] {
            assert!(retained.exists());
        }
        assert!(!updates_dir(home).exists());
        Ok(())
    }

    #[test]
    fn picks_the_highest_compatible_release_even_if_latest_is_on_a_different_line() {
        let metadata = json!({"versions": {
            "0.3.0-rc.2": {}, "0.3.2-rc.2": {}, "0.3.0-rc.10": {},
            "0.3.0-rc.11": {"deprecated":"withdrawn"}, "bad": {},
            "0.3.3": {}, "0.3.1-alpha.3": {}, "0.3.0-alpha.7": {}, "0.4.0-rc.1": {}, "1.3.0-rc.1": {}
        }});
        let next = |current: &str, base: &str| {
            newest_compatible(
                &metadata,
                &install::engine_version(current).unwrap(),
                &Version::parse(base).unwrap(),
            )
            .map(|v| v.to_string())
        };
        let rc = "0.3.0-rc.2";
        assert_eq!(next("0.3.0rc2", rc).as_deref(), Some("0.3.0-rc.10"));
        assert_eq!(next("0.3.0-rc.10+build", rc), None);
        assert_eq!(next("0.3.7-rc.1", rc), None);
        assert_eq!(next("0.2.9-rc.1", rc), None);
        assert_eq!(
            next("0.3.0a1", "0.3.0-alpha.2").as_deref(),
            Some("0.3.0-alpha.7")
        );
        assert_eq!(next("v0.3.1", "0.3.0").as_deref(), Some("0.3.3"));
    }

    #[tokio::test]
    async fn stopped_engine_cannot_be_updated() {
        let home = tempfile::tempdir().unwrap();
        let svc = DshNshService::new(home.path().into(), "nsh".into(), 0).unwrap();
        assert!(svc.check_engine_update().await.unwrap().is_null());
        assert!(
            svc.apply_engine_update(json!({"current":"1.0.0","latest":"1.2.3"}))
                .await
                .is_err()
        );
        assert!(install::selected_update(home.path()).is_none());
    }

    #[tokio::test]
    async fn incompatible_engine_requires_consent_before_using_the_baseline() -> Result<()> {
        let home = tempfile::tempdir()?;
        let svc = DshNshService::new(home.path().into(), "nsh".into(), 0)?;
        assert!(svc.use_engine_baseline().await.is_err());
        let active = active_file(home.path());
        assert!(!active.exists());
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "requires incompatible system DSH, Node and network access"]
    async fn isolated_live_upgrade() -> Result<()> {
        let home = tempfile::tempdir()?;
        let svc = DshNshService::new(home.path().into(), "nsh".into(), 0)?;
        let before = svc.ensure_dsh_connected(false).await?;
        assert_eq!(before.dsh_version.as_deref(), Some(install::DSH_VERSION));
        assert!(before.engine_mismatch.is_none());
        let offer = svc.check_engine_update().await?;
        eprintln!("DSH: {offer}");
        ensure!(!offer.is_null(), "requires an update");
        let after = svc.apply_engine_update(offer.clone()).await?;
        assert_eq!(after["dshVersion"], offer["latest"]);
        assert_ne!(after["dshPid"], json!(before.dsh_pid));
        assert!(svc.check_engine_update().await?.is_null());
        svc.stop_dsh().await?;
        assert_eq!(
            svc.ensure_dsh_connected(false).await?.dsh_version.unwrap(),
            offer["latest"]
        );
        svc.stop_dsh().await?;
        Ok(())
    }
}

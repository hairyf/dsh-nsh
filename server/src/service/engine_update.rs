//! Native-only, opt-in upgrades of a locally owned DSH. Never replace a user's CLI.
use super::*;
use crate::install::{self, update_entry, updates_dir};
use anyhow::{Context, ensure};
use semver::Version;
use std::{fs, process::Stdio, time::Duration};
use uuid::Uuid;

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
        .get("https://registry.npmjs.org/@deepseek-ai%2fdsh")
        .header("Accept", "application/vnd.npm.install-v1+json")
        .send()
        .await?
        .error_for_status()?
        .json::<Value>()
        .await?;
    Ok(newest_compatible(&metadata, current, &install::baseline()))
}

fn lock_updates(root: &Path) -> Result<fs::File> {
    fs::create_dir_all(root)?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(root.join("update.lock"))?;
    fs2::FileExt::try_lock_exclusive(&lock).context("DSH update already in progress")?;
    Ok(lock)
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

// Keep staging separate from both the active installation and the profile's dependencies.
struct Candidate {
    dir: PathBuf,
    keep: bool,
}
impl Drop for Candidate {
    fn drop(&mut self) {
        if !self.keep {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }
}

impl DshNshService {
    fn update_stage(&self, stage: &str, percent: u8) {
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
        let root = updates_dir(&self.dsh_home);
        let _lock = lock_updates(&root)?;
        // Another window may already have installed a compatible update.
        if install::detect_dsh(&self.dsh_home).is_none() {
            crate::store::write_atomic(
                &root.join("active"),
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
        let root = updates_dir(&self.dsh_home);
        let _lock = lock_updates(&root)?;
        self.update_stage("metadata", 5);
        let before = self.runtime_status();
        let offer = self.check_engine_update().await?;
        ensure!(
            !offer.is_null() && offer == params,
            "DSH version changed; check again"
        );
        let latest = offer["latest"].as_str().unwrap();
        let active = root.join("active");
        let previous = match fs::read(&active) {
            Ok(bytes) => Some(bytes),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(e.into()),
        };
        let id = Uuid::new_v4();
        let dir = root.join(id.to_string());
        fs::create_dir(&dir)?;
        let mut candidate = Candidate { dir, keep: false };
        let entry = update_entry(&self.dsh_home, id);
        self.update_stage("download", 20);
        let mut cmd = crate::tools::npm_command(&self.dsh_home).await?;
        cmd.current_dir(&candidate.dir)
            .args([
                "install",
                "--prefix",
                ".",
                "--no-audit",
                "--no-fund",
                "--ignore-scripts",
                "--registry=https://registry.npmjs.org",
                "--global=false",
            ])
            .arg(format!("{}@{latest}", install::NPM_DSH_PACKAGE));
        run(cmd, 600).await.context("npm install failed")?;
        self.update_stage("verify", 75);
        let mut probe = install::build_dsh_command(&entry, &self.dsh_home);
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
        self.update_stage("stop", 85);
        self.stop_locked().await?;
        let result: Result<RuntimeStatus> = async {
            crate::store::write_atomic(&active, id.to_string().as_bytes(), true)?;
            candidate.keep = true;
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
                self.update_stage("done", 100);
                Ok(serde_json::to_value(status)?)
            }
            Err(err) => {
                self.update_stage("rollback", 95);
                self.stop_locked().await?;
                if candidate.keep {
                    match previous {
                        Some(bytes) => crate::store::write_atomic(&active, &bytes, true)?,
                        None => fs::remove_file(&active)?,
                    }
                    candidate.keep = false;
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
        let active = updates_dir(home.path()).join("active");
        assert!(!active.exists());
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "requires incompatible system DSH, Node and network access"]
    async fn isolated_live_upgrade() -> Result<()> {
        let home = tempfile::tempdir()?;
        let svc = DshNshService::new(home.path().into(), "nsh".into(), 0)?;
        svc.ensure_dsh_connected(false).await.unwrap_err();
        let mismatch = svc
            .runtime_status()
            .engine_mismatch
            .context("expected incompatible DSH")?;
        eprintln!("{mismatch}");
        assert!(!install::managed_runtime_dir(home.path()).exists());
        svc.use_engine_baseline().await?;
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

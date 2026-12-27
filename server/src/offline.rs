//! Archive sources, not a second installer. Standard builds reference no assets.
use crate::install::{self, current_platform_target};
use crate::types::DshBinaryInfo;
use anyhow::{Context, Result, ensure};
use std::{fs, path::Path};

pub(crate) struct Bundle {
    pub node: &'static [u8],
    pub pnpm: &'static [u8],
    wheel: &'static [u8],
    digest: &'static str,
}

#[cfg(not(dsh_offline))]
pub(crate) static BUNDLE: Option<Bundle> = None;
#[cfg(dsh_offline)]
pub(crate) static BUNDLE: Option<Bundle> = Some(Bundle {
    node: include_bytes!(concat!(env!("DSH_NSH_OFFLINE_DIR"), "/node.archive")),
    pnpm: include_bytes!(concat!(env!("DSH_NSH_OFFLINE_DIR"), "/pnpm.tgz")),
    wheel: include_bytes!(concat!(env!("DSH_NSH_OFFLINE_DIR"), "/dsh.whl")),
    digest: include_str!(concat!(env!("DSH_NSH_OFFLINE_DIR"), "/dsh.sha256")),
});

impl Bundle {
    // Keep the seed separate from both online installs and user-selected upgrades.
    fn dir(&self, home: &Path) -> std::path::PathBuf {
        home.join("dsh-runtimes")
            .join(format!("nsh-seed-{}", &self.digest[..16]))
    }

    pub fn installed(&self, home: &Path) -> Option<DshBinaryInfo> {
        let dir = self.dir(home);
        let path = dir.join(current_platform_target()?.binary_name);
        if !dir.symlink_metadata().ok()?.is_dir() || !path.symlink_metadata().ok()?.is_file() {
            return None;
        }
        Some(DshBinaryInfo {
            version: install::probe_dsh_version(&path, home),
            path: path.to_string_lossy().into_owned(),
            source: "managed-wheel".into(),
        })
    }

    pub async fn install(&'static self, home: &Path) -> Result<DshBinaryInfo> {
        let home = home.to_owned();
        tokio::task::spawn_blocking(move || {
            let target = current_platform_target().context("unsupported offline platform")?;
            let dir = self.dir(&home);
            fs::create_dir_all(dir.parent().unwrap())?;
            let lock = fs::File::options()
                .create(true)
                .truncate(false)
                .write(true)
                .open(dir.with_extension("lock"))?;
            fs2::FileExt::lock_exclusive(&lock)?;
            if let Some(info) = install::detect_dsh(&home) {
                return Ok(info);
            }
            install::verify_sha256(self.wheel, self.digest)?;
            ensure!(!dir.try_exists()?, "offline DSH directory already occupied");
            install::extract_runtime_wheel(self.wheel, &dir, target.binary_name)?;
            self.installed(&home)
                .context("missing embedded DSH executable")
        })
        .await?
    }
}

#[cfg(all(test, dsh_offline))]
pub(crate) fn check_boot(home: &Path, report: &serde_json::Value) -> Result<()> {
    let tools = report["tools"].as_array().unwrap();
    for (name, version) in [
        ("DSH", "0.3.0-rc.2"),
        ("Node.js", "v24.24.0"),
        ("npm", "11.21.3"),
        ("pnpm", "11.28.5"),
    ] {
        let tool = tools.iter().find(|t| t["name"] == name).unwrap();
        assert_eq!(tool["version"], version);
    }
    let bundle = BUNDLE.as_ref().unwrap();
    let binary = bundle
        .dir(home)
        .join(current_platform_target().unwrap().binary_name);
    assert_eq!(
        tools[0]["path"].as_str().map(Path::new),
        Some(binary.as_path())
    );
    let mut cmd = install::background_command(crate::tools::node(home));
    crate::tools::configure(home, &mut cmd)?;
    let out = cmd
        .args(["-p", "process.platform + '-' + process.arch"])
        .output()?;
    assert!(out.status.success());
    assert_eq!(
        String::from_utf8(out.stdout)?.trim(),
        std::env::var("EXPECTED_PLATFORM")?
    );
    Ok(())
}

#[cfg(all(test, not(dsh_offline)))]
#[test]
fn standard_has_no_payload() {
    assert!(BUNDLE.is_none());
}

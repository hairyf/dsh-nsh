//! Archive sources, not a second installer. Standard builds reference no assets.
use crate::install;
use crate::types::DshBinaryInfo;
use anyhow::{Context, Result, ensure};
use std::{fs, path::Path};

pub(crate) struct Bundle {
    pub node: &'static [u8],
    pub pnpm: &'static [u8],
    runtime: &'static [u8],
    digest: &'static str,
}

#[cfg(not(dsh_offline))]
pub(crate) static BUNDLE: Option<Bundle> = None;
#[cfg(dsh_offline)]
pub(crate) static BUNDLE: Option<Bundle> = Some(Bundle {
    node: include_bytes!(concat!(env!("DSH_NSH_OFFLINE_DIR"), "/node.archive")),
    pnpm: include_bytes!(concat!(env!("DSH_NSH_OFFLINE_DIR"), "/pnpm.tgz")),
    runtime: include_bytes!(concat!(env!("DSH_NSH_OFFLINE_DIR"), "/dsh.tgz")),
    digest: include_str!(concat!(env!("DSH_NSH_OFFLINE_DIR"), "/dsh.sha256")),
});

const ENTRY: &str = "node_modules/@deepseek-ai/dsh/lib/bin.js";

impl Bundle {
    // Keep each embedded seed separate from online installs.
    fn dir(&self, home: &Path) -> std::path::PathBuf {
        home.join("dsh-runtimes")
            .join(format!("nsh-seed-{}", &self.digest[..16]))
    }

    pub fn installed(&self, home: &Path) -> Option<DshBinaryInfo> {
        let dir = self.dir(home);
        let path = dir.join(ENTRY);
        if !dir.symlink_metadata().ok()?.is_dir() || !path.symlink_metadata().ok()?.is_file() {
            return None;
        }
        install::pinned_binary(&path, home, "managed-npm")
    }

    pub async fn install(&'static self, home: &Path) -> Result<DshBinaryInfo> {
        let home = home.to_owned();
        tokio::task::spawn_blocking(move || {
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
            install::verify_sha256(self.runtime, self.digest)?;
            ensure!(!dir.try_exists()?, "offline DSH directory already occupied");
            let stage = dir.with_extension(uuid::Uuid::new_v4().to_string());
            fs::create_dir(&stage)?;
            let result = (|| {
                install::extract_tar_gz_bytes(self.runtime, &stage)?;
                let mut info = install::pinned_binary(&stage.join(ENTRY), &home, "managed-npm")
                    .context("invalid embedded DSH runtime")?;
                fs::rename(&stage, &dir)?;
                info.path = dir.join(ENTRY).to_string_lossy().into_owned();
                Ok(info)
            })();
            if result.is_err() {
                let _ = fs::remove_dir_all(stage);
            }
            result
        })
        .await?
    }
}

#[cfg(all(test, dsh_offline))]
pub(crate) fn check_boot(home: &Path, report: &serde_json::Value) -> Result<()> {
    let tools = report["tools"].as_array().unwrap();
    for (name, version) in [
        ("DSH", install::DSH_VERSION),
        ("Node.js", "v24.24.0"),
        ("npm", "11.21.3"),
        ("pnpm", "11.28.5"),
    ] {
        let tool = tools.iter().find(|t| t["name"] == name).unwrap();
        assert_eq!(tool["version"], version);
    }
    let bundle = BUNDLE.as_ref().unwrap();
    let binary = bundle.dir(home).join(ENTRY);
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

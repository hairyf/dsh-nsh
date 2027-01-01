//! Private pnpm for DSH. The caller provides Node >=22.13 on the child PATH.
use std::{
    fs, io,
    path::{Component, Path, PathBuf},
};

use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use flate2::read::GzDecoder;
use sha2::{Digest, Sha512};

// Match deepseek-harness's packageManager; pin npm dist.integrity independently of downloads.
pub(crate) const VERSION: &str = "11.28.5";
const SHA512: &str =
    "SEVj0wtMKtJ8tIqpT/KzAtvOvI/2vyiBbCWJiG4UbOf3bzVPO8GkOOb16XaMMCqgpvet2CMpA81M+BQmy8FNng==";
#[cfg(windows)]
const SHIM: (&str, &str) = (
    "pnpm.cmd",
    "@echo off\r\n@node.exe \"%~dp0pnpm.mjs\" %*\r\n",
);
#[cfg(not(windows))]
const SHIM: (&str, &str) = (
    "pnpm",
    "#!/bin/sh\nexec node \"$(dirname \"$0\")/pnpm.mjs\" \"$@\"\n",
);

pub fn bin_dir(home: &Path) -> PathBuf {
    home.join("dsh-runtimes")
        .join("pnpm")
        .join(VERSION)
        .join("bin")
}

fn ready(root: &Path) -> bool {
    root.join("bin/pnpm.mjs").is_file()
        && root.join("dist/pnpm.mjs").is_file()
        && fs::read_to_string(root.join("bin").join(SHIM.0)).is_ok_and(|s| s == SHIM.1)
        && fs::read_to_string(root.join(".integrity")).is_ok_and(|s| s == SHA512)
}

pub(crate) fn installed(home: &Path) -> bool {
    bin_dir(home).parent().is_some_and(ready)
}

pub async fn ensure(home: &Path) -> Result<PathBuf> {
    ensure_reporting(home, &|_, _, _| {}, &|_| {}).await
}

pub(crate) async fn ensure_reporting(
    home: &Path,
    progress: &impl Fn(&str, u8, &str),
    transfer: &impl Fn(crate::types::DownloadTransfer),
) -> Result<PathBuf> {
    #[cfg(target_os = "android")]
    let _ = transfer;
    let bin = bin_dir(home);
    let root = bin.parent().unwrap().to_owned();
    let (lock, installed) = tokio::task::spawn_blocking({
        let root = root.clone();
        move || -> Result<_> {
            let parent = root.parent().unwrap();
            fs::create_dir_all(parent)?;
            let lock = fs::File::options()
                .create(true)
                .truncate(false)
                .read(true)
                .write(true)
                .open(parent.join("install.lock"))?;
            fs2::FileExt::lock_exclusive(&lock)?;
            Ok((lock, ready(&root)))
        }
    })
    .await??;
    if installed {
        return Ok(bin);
    }

    if crate::offline::BUNDLE.is_some() {
        progress("tools-pnpm", 0, "bundled");
    }
    let bytes = match &crate::offline::BUNDLE {
        Some(bundle) => std::borrow::Cow::Borrowed(bundle.pnpm),
        #[cfg(not(target_os = "android"))]
        None => std::borrow::Cow::Owned(
            crate::tools::download_archive(
                home,
                "tools-pnpm",
                reqwest::Client::builder()
                    .timeout(std::time::Duration::from_secs(120))
                    .redirect(reqwest::redirect::Policy::none()),
                16 * 1024 * 1024,
                |prefs| match prefs.install_source {
                    // Use the mirror's CDN directly without following redirects.
                    crate::environment::InstallSource::Npmmirror => format!(
                        "https://cdn.npmmirror.com/packages/pnpm/{VERSION}/pnpm-{VERSION}.tgz"
                    ),
                    _ => format!("{}/pnpm/-/pnpm-{VERSION}.tgz", prefs.registry()),
                },
                progress,
                transfer,
            )
            .await?,
        ),
        #[cfg(target_os = "android")]
        None => std::borrow::Cow::Owned(crate::install::android::asset("pnpm.tgz").await?),
    };
    tokio::task::spawn_blocking(move || {
        // Keep the cross-process lock through publication even if the caller cancels.
        let _lock = lock;
        install(&root, &bytes)
    })
    .await?
    .with_context(|| format!("install private pnpm {VERSION}"))?;
    Ok(bin)
}

fn install(root: &Path, bytes: &[u8]) -> Result<()> {
    ensure!(
        STANDARD.encode(Sha512::digest(bytes)) == SHA512,
        "pnpm SHA-512 mismatch"
    );
    let stage = root.with_file_name(format!(".staging-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&stage)?;
    let result = (|| -> Result<()> {
        extract(&stage, bytes)?;
        let shim = stage.join("bin").join(SHIM.0);
        fs::write(&shim, SHIM.1)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&shim, fs::Permissions::from_mode(0o755))?;
        }
        fs::write(stage.join(".integrity"), SHA512)?;
        ensure!(ready(&stage), "incomplete pnpm package");
        crate::toolchain::publish(&stage, root)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(stage);
    }
    result
}

fn extract(stage: &Path, bytes: &[u8]) -> Result<()> {
    // npm ships only files. Never restore links, device nodes, or archive permissions.
    for entry in tar::Archive::new(GzDecoder::new(bytes)).entries()? {
        let mut entry = entry?;
        ensure!(
            entry.header().entry_type().is_file(),
            "unexpected pnpm archive entry"
        );
        let path = entry.path()?;
        let relative = path
            .strip_prefix("package")
            .context("unexpected pnpm archive root")?;
        ensure!(
            !relative.as_os_str().is_empty()
                && relative
                    .components()
                    .all(|part| matches!(part, Component::Normal(_)))
                && !relative.to_string_lossy().contains(':')
                && (cfg!(windows) || !relative.to_string_lossy().contains('\\')),
            "unsafe pnpm archive path"
        );
        let dest = stage.join(relative);
        fs::create_dir_all(dest.parent().unwrap())?;
        let mut file = fs::File::create_new(dest)?;
        io::copy(&mut entry, &mut file)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_digest_before_writing() {
        let home = tempfile::tempdir().unwrap();
        assert!(install(&home.path().join(VERSION), b"corrupt").is_err());
        assert_eq!(fs::read_dir(home.path()).unwrap().count(), 0);
    }

    #[tokio::test]
    #[ignore = "requires npm registry and Node >=22.13"]
    async fn provisions_pinned_cli() -> Result<()> {
        let home = tempfile::tempdir()?;
        let bin = ensure(home.path()).await?;
        let output = std::process::Command::new(bin.join(SHIM.0))
            .current_dir(home.path())
            .arg("--version")
            .output()?;
        ensure!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(String::from_utf8(output.stdout)?.trim(), VERSION);
        assert_eq!(ensure(home.path()).await?, bin);
        Ok(())
    }
}

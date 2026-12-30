//! The managed tool is private to this DSH home. Digests are pinned to the
//! official https://github.com/cloudflare/cloudflared/releases/tag/2026.12.2 assets.
use super::Status;
use anyhow::{Context, Result, ensure};
use std::{
    env::consts::{ARCH, OS},
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::sync::watch;

const VERSION: &str = "2026.12.2";
const MAX_SIZE: usize = 96 * 1024 * 1024;

fn release() -> Option<(&'static str, &'static str)> {
    Some(match (OS, ARCH) {
        ("windows", "x86_64" | "aarch64") => (
            "windows-amd64.exe",
            "6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264",
        ),
        ("macos", "aarch64") => (
            "darwin-arm64.tgz",
            "9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3",
        ),
        ("macos", "x86_64") => (
            "darwin-amd64.tgz",
            "f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97",
        ),
        ("linux", "x86_64") => (
            "linux-amd64",
            "758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2",
        ),
        ("linux", "aarch64") => (
            "linux-arm64",
            "4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947",
        ),
        _ => return None,
    })
}

fn cache(home: &Path) -> PathBuf {
    home.join("dsh-runtimes")
        .join(format!("cloudflared-{VERSION}-{OS}-{ARCH}"))
}

fn executable(dir: &Path) -> PathBuf {
    dir.join(if cfg!(windows) {
        "cloudflared.exe"
    } else {
        "cloudflared"
    })
}

pub(super) fn installed(home: &Path) -> Option<PathBuf> {
    if let Ok(path) = which::which_global("cloudflared")
        && path.is_absolute()
    {
        return Some(path);
    }
    let dir = cache(home);
    let path = executable(&dir);
    (path.is_file() && fs::read_to_string(dir.join(".sha256")).ok()? == release()?.1)
        .then_some(path)
}

fn unpack(bytes: Vec<u8>, asset: &str) -> Result<Vec<u8>> {
    if !asset.ends_with(".tgz") {
        return Ok(bytes);
    }
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(bytes.as_slice()));
    for entry in archive.entries()? {
        let entry = entry?;
        if entry.header().entry_type().is_file()
            && entry
                .path()?
                .file_name()
                .is_some_and(|name| name == "cloudflared")
        {
            let mut binary = Vec::new();
            entry.take(MAX_SIZE as u64 + 1).read_to_end(&mut binary)?;
            ensure!(
                !binary.is_empty() && binary.len() <= MAX_SIZE,
                "invalid binary"
            );
            return Ok(binary);
        }
    }
    anyhow::bail!("missing binary")
}

async fn fetch(home: &Path, asset: &str, progress: &watch::Sender<Status>) -> Result<Vec<u8>> {
    progress.send_replace(Status::Downloading(0));
    let url = format!(
        "https://github.com/cloudflare/cloudflared/releases/download/{VERSION}/cloudflared-{asset}"
    );
    let mut response = crate::environment::client(home, reqwest::Client::builder())
        .https_only(true)
        .timeout(Duration::from_secs(300))
        .build()?
        .get(url)
        .send()
        .await?
        .error_for_status()?;
    let total = response.content_length().filter(|n| *n > 0);
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        ensure!(bytes.len() + chunk.len() <= MAX_SIZE, "oversized binary");
        bytes.extend_from_slice(&chunk);
        if let Some(total) = total {
            progress.send_replace(Status::Downloading(
                (100 * bytes.len() as u64 / total).min(100),
            ));
        }
    }
    Ok(bytes)
}

pub(super) async fn ensure(home: &Path, progress: &watch::Sender<Status>) -> Result<PathBuf> {
    if let Some(path) = installed(home) {
        return Ok(path);
    }
    let (asset, digest) = release().context("unsupported")?;
    let bytes = fetch(home, asset, progress).await.context("download")?;
    progress.send_replace(Status::Verifying);
    let root = cache(home);
    tokio::task::spawn_blocking(move || -> Result<PathBuf> {
        crate::install::verify_sha256(&bytes, digest)?;
        let binary = unpack(bytes, asset)?;
        let parent = root.parent().context("invalid cache directory")?;
        fs::create_dir_all(parent)?;
        let stage = tempfile::tempdir_in(parent)?;
        let file = executable(stage.path());
        fs::write(&file, binary)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&file, fs::Permissions::from_mode(0o700))?;
        }
        fs::write(stage.path().join(".sha256"), digest)?;
        crate::toolchain::publish(stage.path(), &root)?;
        Ok(executable(&root))
    })
    .await
    .context("verify")?
    .context("verify")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "downloads the pinned release into an isolated home"]
    async fn download_and_reuse() -> Result<()> {
        let home = tempfile::tempdir()?;
        let (tx, _) = watch::channel(Status::Starting);
        let tool = ensure(home.path(), &tx).await?;
        let output = crate::install::background_command(&tool)
            .arg("--version")
            .output()?;
        ensure!(output.status.success());
        ensure!(ensure(home.path(), &tx).await? == tool);
        Ok(())
    }
}

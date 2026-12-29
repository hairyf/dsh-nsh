//! A versioned Node distribution private to the application home.
use anyhow::{Context, Result, ensure};
use std::borrow::Cow;
use std::{
    env::consts::{ARCH, OS},
    fs::{self, File},
    io::{self, Cursor},
    path::{Component, Path, PathBuf},
    time::Duration,
};

pub(crate) const VERSION: &str = "24.24.0";

// https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
fn release() -> Option<(&'static str, &'static str)> {
    Some(match (OS, ARCH) {
        ("windows", "x86_64") => (
            "win-x64",
            "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
        ),
        ("windows", "aarch64") => (
            "win-arm64",
            "e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f",
        ),
        ("macos", "x86_64") => (
            "darwin-x64",
            "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272",
        ),
        ("macos", "aarch64") => (
            "darwin-arm64",
            "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14",
        ),
        ("linux" | "android", "x86_64") => (
            "linux-x64",
            "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
        ),
        ("linux" | "android", "aarch64") => (
            "linux-arm64",
            "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8",
        ),
        _ => return None,
    })
}

pub fn available() -> bool {
    release().is_some()
}

fn distribution() -> String {
    let platform = release().map_or("unsupported", |r| r.0);
    format!("node-v{VERSION}-{platform}")
}

fn binaries(root: &Path) -> PathBuf {
    if cfg!(windows) {
        root.to_owned()
    } else {
        root.join("bin")
    }
}

pub fn bin_dir(home: &Path) -> PathBuf {
    binaries(&home.join("dsh-runtimes").join(distribution()))
}

// The caller holds the distribution's install lock. Roll back a failed rename
// before releasing it so concurrent readers can still use the previous copy.
pub(crate) fn publish(stage: &Path, root: &Path) -> Result<()> {
    let previous = stage.with_file_name(format!(".previous-{}", uuid::Uuid::new_v4()));
    let replace = root.try_exists()?;
    if replace {
        fs::rename(root, &previous)?;
    }
    if let Err(error) = fs::rename(stage, root) {
        if replace {
            fs::rename(&previous, root).context("Restore previous managed tool")?;
        }
        return Err(error.into());
    }
    if replace {
        let _ = fs::remove_dir_all(previous);
    }
    Ok(())
}

#[cfg(target_os = "android")]
fn android_shims(stage: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let spec = crate::install::android_glibc_spec(ARCH).context("Unsupported Android ABI")?;
    let bin = stage.join("android-bin");
    fs::create_dir(&bin)?;
    let write = |name: &str, script: String| -> Result<()> {
        let path = bin.join(name);
        fs::write(&path, format!("#!/system/bin/sh\n{script}\n"))?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o755))?;
        Ok(())
    };
    write(
        "node",
        format!(
            r#"bin="${{0%/*}}"
root="$bin/../../android-glibc"
unset LD_LIBRARY_PATH LD_PRELOAD
exec "$root/{}" --library-path "$root/usr/lib/{1}:$root/lib/{1}:$root/usr/lib:$root/lib" "$bin/../bin/node" "$@""#,
            spec.loader_rel_path, spec.lib_triplet
        ),
    )?;
    for name in ["npm", "npx"] {
        write(
            name,
            format!(
                r#"exec "${{0%/*}}/node" "${{0%/*}}/../lib/node_modules/npm/bin/{name}-cli.js" "$@""#
            ),
        )?;
    }
    Ok(())
}

fn complete(root: &Path, digest: &str) -> bool {
    #[cfg(target_os = "android")]
    if !root.join("android-bin/node").is_file() {
        return false;
    }
    let files = if cfg!(windows) {
        ["node.exe", "npm.cmd", "node_modules/npm/bin/npm-cli.js"]
    } else {
        ["bin/node", "bin/npm", "lib/node_modules/npm/bin/npm-cli.js"]
    };
    fs::read_to_string(root.join(".sha256")).is_ok_and(|s| s == digest)
        && files.iter().all(|p| {
            root.join(p)
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() > 0)
        })
}

pub async fn ensure(home: &Path) -> Result<PathBuf> {
    let (_, digest) =
        release().with_context(|| format!("No private Node build for {OS}/{ARCH}"))?;
    let parent = home.join("dsh-runtimes");
    let name = distribution();
    let root = parent.join(&name);
    if complete(&root, digest) {
        return Ok(binaries(&root));
    }
    fs::create_dir_all(&parent)?;
    let lock = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(parent.join(format!("{name}.lock")))?;
    loop {
        match fs2::FileExt::try_lock_exclusive(&lock) {
            Ok(()) => break,
            Err(e) if e.raw_os_error() == fs2::lock_contended_error().raw_os_error() => {
                tokio::time::sleep(Duration::from_millis(200)).await
            }
            Err(e) => return Err(e.into()),
        }
    }
    if complete(&root, digest) {
        return Ok(binaries(&root));
    }

    let bytes = match &crate::offline::BUNDLE {
        Some(bundle) => Cow::Borrowed(bundle.node),
        None => Cow::Owned(download(home, &name).await?),
    };

    tokio::task::spawn_blocking(move || {
        // Retain the lock even if the caller cancels while extraction is running.
        let _lock = lock;
        crate::install::verify_sha256(&bytes, digest).context("verify private Node archive")?;
        let stage = parent.join(format!(".node-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&stage)?;
        let result = (|| -> Result<PathBuf> {
            extract(&bytes, &name, &stage)?;
            #[cfg(target_os = "android")]
            android_shims(&stage)?;
            fs::write(stage.join(".sha256"), digest)?;
            ensure!(complete(&stage, digest), "Incomplete Node/npm distribution");
            publish(&stage, &root)?;
            Ok(binaries(&root))
        })();
        let _ = fs::remove_dir_all(&stage);
        result
    })
    .await?
}

async fn download(home: &Path, name: &str) -> Result<Vec<u8>> {
    let ext = if cfg!(windows) { "zip" } else { "tar.gz" };
    let url = format!("https://nodejs.org/dist/v{VERSION}/{name}.{ext}");
    let mut response = crate::environment::client(home, reqwest::Client::builder())
        .https_only(true)
        .timeout(Duration::from_secs(300))
        .build()?
        .get(url)
        .send()
        .await?
        .error_for_status()?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        ensure!(
            bytes.len() + chunk.len() <= 96 * 1024 * 1024,
            "Oversized Node archive"
        );
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

// Only regular files are copied. Never create links from archive-supplied targets.
fn destination(stage: &Path, name: &str, path: &Path) -> Result<PathBuf> {
    let relative = path.strip_prefix(name)?;
    ensure!(
        relative
            .components()
            .all(|c| matches!(c, Component::Normal(_))),
        "Unsafe Node archive path"
    );
    let out = stage.join(relative);
    fs::create_dir_all(out.parent().context("Missing archive parent")?)?;
    Ok(out)
}

#[cfg(windows)]
fn extract(bytes: &[u8], name: &str, stage: &Path) -> Result<()> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index)?;
        if !entry.is_file() {
            continue;
        }
        let path = entry.enclosed_name().context("Invalid Node ZIP path")?;
        ensure!(!entry.name().contains(':'), "Invalid Windows path");
        let out = destination(stage, name, &path)?;
        io::copy(&mut entry, &mut File::create_new(out)?)?;
    }
    Ok(())
}

#[cfg(not(windows))]
fn extract(bytes: &[u8], name: &str, stage: &Path) -> Result<()> {
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(Cursor::new(bytes)));
    for entry in archive.entries()? {
        let mut entry = entry?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let out = destination(stage, name, &entry.path()?)?;
        let mut file = File::create_new(out)?;
        io::copy(&mut entry, &mut file)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(fs::Permissions::from_mode(entry.header().mode()? & 0o755))?;
        }
    }
    #[cfg(unix)]
    for command in ["npm", "npx"] {
        std::os::unix::fs::symlink(
            format!("../lib/node_modules/npm/bin/{command}-cli.js"),
            stage.join("bin").join(command),
        )?;
    }
    Ok(())
}

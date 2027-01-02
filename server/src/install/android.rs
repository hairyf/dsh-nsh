//! DSH Go's compatible launch path. Android executes the APK's native PRoot,
//! while Node, DSH and their subprocesses see an Ubuntu filesystem.
mod device;

use super::{android_glibc_dir, android_glibc_spec, ubuntu_ready};
use crate::{environment::InstallSource, toolchain};
use anyhow::{Context, Result, ensure};
use std::{
    fs::{self, File},
    os::unix::fs::PermissionsExt,
    path::Path,
    process::Command,
};

fn install_lock(home: &Path) -> Result<File> {
    let parent = home.join("dsh-runtimes");
    fs::create_dir_all(&parent)?;
    let lock = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(parent.join("android-install.lock"))?;
    fs2::FileExt::lock_exclusive(&lock)?;
    Ok(lock)
}

pub(super) async fn prepare(
    home: &Path,
    progress: &impl Fn(&str, u8, &str),
    transfer: &impl Fn(crate::types::DownloadTransfer),
) -> Result<()> {
    crate::tools::ensure_with_progress(home, progress, transfer).await?;
    let home = home.to_owned();
    let lock = {
        let home = home.clone();
        tokio::task::spawn_blocking(move || install_lock(&home)).await??
    };
    let root = android_glibc_dir(&home);
    let arch = std::env::consts::ARCH;
    if !ubuntu_ready(&root, arch) {
        let spec = android_glibc_spec(arch).context("Unsupported Android ABI")?;
        let bytes = crate::tools::download_archive(
            &home,
            "glibc-download",
            reqwest::Client::builder().timeout(std::time::Duration::from_secs(300)),
            64 * 1024 * 1024,
            |prefs| {
                let base = match prefs.install_source {
                    InstallSource::Npmmirror => {
                        "https://mirrors.tuna.tsinghua.edu.cn/ubuntu-cdimage"
                    }
                    _ => "https://cdimage.ubuntu.com",
                };
                format!(
                    "{base}/ubuntu-base/releases/24.04/release/{}",
                    spec.filename
                )
            },
            progress,
            transfer,
        )
        .await?;
        progress("glibc-verify", 0, "verifying Ubuntu Base");
        super::verify_sha256(&bytes, spec.sha256)?;
        progress("glibc-extract", 0, "extracting Ubuntu Base");
        let dest = root.clone();
        let parent = home.join("dsh-runtimes");
        let lease = lock.try_clone()?;
        tokio::task::spawn_blocking(move || -> Result<()> {
            let _lease = lease;
            let stage = tempfile::Builder::new()
                .prefix(".ubuntu-")
                .tempdir_in(parent)?;
            super::ubuntu::unpack(&bytes, stage.path())?;
            fs::write(stage.path().join(".sha256"), spec.sha256)?;
            ensure!(
                ubuntu_ready(stage.path(), arch),
                "Incomplete Ubuntu runtime"
            );
            toolchain::publish(stage.path(), &dest)
        })
        .await??;
    }
    tokio::task::spawn_blocking(move || {
        let _lock = lock;
        for folder in [
            "home",
            "tmp",
            "dsh-runtimes/proot-tmp",
            "dsh-runtimes/shm",
            "dsh-runtimes/empty",
            "dsh-runtimes/.l2s",
        ] {
            fs::create_dir_all(home.join(folder))?;
        }
        device::write_dns(&root)?;
        let launcher = device::native_lib_dir()?.join("libproot.so");
        ensure!(launcher.is_file(), "Missing bundled Android launcher");
        Ok(())
    })
    .await?
}

pub(super) fn prepare_binaries(dir: &Path) -> Result<()> {
    let cpu = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x64"
    };
    for path in [
        format!("@vscode/ripgrep-linux-{cpu}/bin/rg"),
        format!("@deepseek-ai/node-addon-system-linux-{cpu}/bin/landlock-run"),
    ] {
        let file = dir.join("node_modules").join(path);
        if file.is_file() {
            fs::set_permissions(file, fs::Permissions::from_mode(0o755))?;
        }
    }
    Ok(())
}

pub(super) fn command(binary: &Path, home: &Path) -> Command {
    let Ok(lib) = device::native_lib_dir() else {
        // The infallible version-probe API treats an unavailable launcher as a failed probe.
        return Command::new("");
    };
    let root = android_glibc_dir(home);
    let runtime = home.join("dsh-runtimes");
    let mut cmd = Command::new(lib.join("libproot.so"));
    cmd.env_clear()
        .env("ANDROID_ROOT", "/system")
        .env("ANDROID_DATA", "/data")
        .env("LD_LIBRARY_PATH", &lib)
        .env("PROOT_LOADER", lib.join("libproot-loader.so"))
        .env("PROOT_TMP_DIR", runtime.join("proot-tmp"))
        .env("PROOT_L2S_DIR", runtime.join(".l2s"))
        .env("HOME", home.join("home"))
        .env("TMPDIR", home.join("tmp"))
        .env("SHELL", "/bin/bash")
        .env("USER", "root")
        .env("LOGNAME", "root")
        .env("LANG", "C.UTF-8")
        .env("UV_USE_IO_URING", "0")
        .env("NARB_DISABLE_NATIVE_CACHE", "1")
        .env("NODE_OPTIONS", "--dns-result-order=ipv4first")
        .env("PATH", "/system/bin:/system/xbin")
        .env("DSH_HOME", home)
        .env("XDG_DATA_DIRS", "/usr/local/share:/usr/share:/system")
        .args([
            "--kill-on-exit",
            "--link2symlink",
            "--sysvipc",
            "-L",
            "-0",
            "-r",
        ])
        .arg(&root)
        // Default to a writable directory. Honor npm and pnpm callers' current_dir.
        .current_dir(home.join("home"));
    for binding in [
        "/dev",
        "/dev/urandom:/dev/random",
        "/proc",
        "/proc/self/fd:/dev/fd",
        "/proc/self/fd/0:/dev/stdin",
        "/proc/self/fd/1:/dev/stdout",
        "/proc/self/fd/2:/dev/stderr",
        "/sys",
        "/system",
        "/apex",
    ] {
        cmd.args(["-b", binding]);
    }
    // Rust and DSH exchange absolute paths for profiles, overlays and workspaces.
    let files = home.parent().unwrap_or(home);
    cmd.arg("-b")
        .arg(format!("{0}:{0}", files.display()))
        .arg("-b")
        .arg(format!("{}/empty:/sys/fs/selinux", runtime.display()))
        .arg("-b")
        .arg(format!("{}/shm:/dev/shm", runtime.display()))
        .args([
            "/usr/bin/env",
            "-u",
            "LD_LIBRARY_PATH",
            "-u",
            "PROOT_LOADER",
            "-u",
            "PROOT_TMP_DIR",
            "-u",
            "PROOT_L2S_DIR",
        ])
        .arg(format!(
            "PATH={}:{}:/usr/local/bin:/usr/bin:/bin",
            toolchain::bin_dir(home).display(),
            crate::managed_pnpm::bin_dir(home).display()
        ))
        .arg(binary);
    cmd
}

// Android terminals run the system shell outside PRoot. Enter the same guest
// with the terminal's working directory, retaining each argument verbatim.
pub(crate) fn terminal_script(home: &Path, args: &[std::path::PathBuf]) -> String {
    fn quote(value: &std::ffi::OsStr) -> String {
        format!("'{}'", value.to_string_lossy().replace('\'', "'\\''"))
    }
    let mut cmd = command(&args[0], home);
    cmd.args(&args[1..]);
    let mut script = String::from("#!/system/bin/sh\nexec /system/bin/env -i");
    for (name, value) in cmd.get_envs() {
        if let Some(value) = value {
            script.push_str(&format!(" {}={}", name.to_string_lossy(), quote(value)));
        }
    }
    // Android's env treats APK paths containing '=' as assignments. Pass the
    // executable as a positional argument to a shell with a fixed path.
    script.push_str(r#" /system/bin/sh -c 'exec "$@"' sh"#);
    for word in std::iter::once(cmd.get_program()).chain(cmd.get_args()) {
        script.push(' ');
        script.push_str(&quote(word));
    }
    script.push_str(" \"$@\"\n");
    script
}

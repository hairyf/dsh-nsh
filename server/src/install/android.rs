//! DSH Go's compatible launch path. Android executes the APK's native PRoot,
//! while Node, DSH and their subprocesses see an Ubuntu filesystem.
mod device;

use super::{DshBinaryInfo, android_glibc_dir, android_glibc_spec, managed_runtime_dir};
use crate::{runtime::managed, toolchain};
use anyhow::{Context, Result, ensure};
use std::{
    fs::{self, File},
    io::Read,
    os::unix::fs::PermissionsExt,
    path::Path,
    process::Command,
};

fn read_asset(name: &str) -> Result<Vec<u8>> {
    let abi = match std::env::consts::ARCH {
        "aarch64" => "arm64-v8a",
        "x86_64" => "x86_64",
        arch => anyhow::bail!("Unsupported Android architecture {arch}"),
    };
    let mut apk = zip::ZipArchive::new(File::open(device::apk_path()?)?)?;
    let path = if name == "pnpm.tgz" {
        format!("assets/runtime/{name}")
    } else {
        format!("assets/runtime/{abi}/{name}")
    };
    let mut entry = apk
        .by_name(&path)
        .with_context(|| format!("Missing {path}"))?;
    let mut bytes = Vec::with_capacity(entry.size().try_into()?);
    entry.read_to_end(&mut bytes)?;
    Ok(bytes)
}

pub(crate) async fn asset(name: &'static str) -> Result<Vec<u8>> {
    tokio::task::spawn_blocking(move || read_asset(name)).await?
}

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

pub(super) async fn prepare(home: &Path) -> Result<()> {
    crate::tools::ensure_node(home).await?;
    let home = home.to_owned();
    tokio::task::spawn_blocking(move || {
        let _lock = install_lock(&home)?;
        let root = android_glibc_dir(&home);
        let spec = android_glibc_spec(std::env::consts::ARCH).context("Unsupported Android ABI")?;
        let complete = |dir: &Path| {
            [
                spec.loader_rel_path,
                "usr/bin/env",
                "usr/bin/bash",
                "usr/bin/dash",
            ]
            .iter()
            .all(|file| dir.join(file).is_file())
        };
        // Old installations only extracted libraries. Replace that layer alone.
        if !complete(&root)
            || fs::read_to_string(root.join(".sha256")).ok().as_deref() != Some(spec.sha256)
        {
            let bytes = read_asset("ubuntu.tar.gz")?;
            super::verify_sha256(&bytes, spec.sha256)?;
            let stage = tempfile::Builder::new()
                .prefix(".ubuntu-")
                .tempdir_in(home.join("dsh-runtimes"))?;
            super::ubuntu::unpack(&bytes, stage.path())?;
            ensure!(complete(stage.path()), "Incomplete Ubuntu runtime");
            fs::write(stage.path().join(".sha256"), spec.sha256)?;
            toolchain::publish(stage.path(), &root)?;
        }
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

pub(super) async fn install(home: &Path) -> Result<DshBinaryInfo> {
    let home = home.to_owned();
    tokio::task::spawn_blocking(move || {
        let _lock = install_lock(&home)?;
        let runtime = managed_runtime_dir(&home);
        fs::create_dir_all(&runtime)?;
        let dest = runtime.join("npm");
        if !dest.join(super::npm::INCOMPLETE).exists()
            && let Some(info) =
                super::pinned_binary(&dest.join(managed::ENTRY), &home, "managed-npm")
        {
            return Ok(info);
        }
        let stage = tempfile::Builder::new()
            .prefix(".dsh-")
            .tempdir_in(&runtime)?;
        let bytes = read_asset("dsh.tgz")?;
        let digest = String::from_utf8(read_asset("dsh.sha256")?)?;
        super::verify_sha256(&bytes, &digest)?;
        super::extract_tar_gz_bytes(&bytes, stage.path())?;
        drop(bytes);
        let cpu = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "x64"
        };
        for path in [
            format!("@vscode/ripgrep-linux-{cpu}/bin/rg"),
            format!("@deepseek-ai/node-addon-system-linux-{cpu}/bin/landlock-run"),
        ] {
            let file = stage.path().join("node_modules").join(path);
            if file.is_file() {
                fs::set_permissions(file, fs::Permissions::from_mode(0o755))?;
            }
        }
        let mut info =
            super::pinned_binary(&stage.path().join(managed::ENTRY), &home, "managed-npm")
                .context("Android DSH version probe failed")?;
        toolchain::publish(stage.path(), &dest)?;
        info.path = dest.join(managed::ENTRY).to_string_lossy().into_owned();
        Ok(info)
    })
    .await?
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

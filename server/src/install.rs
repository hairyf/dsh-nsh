use crate::types::DshBinaryInfo;
use anyhow::{Context, Result, anyhow, bail};
use futures_util::StreamExt;
use semver::Version;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

mod npm;

pub const DSH_VERSION: &str = env!("DSH_ENGINE_VERSION");
pub const PYPI_RUNTIME_JSON_URL: &str = concat!(
    "https://pypi.org/pypi/deepseek-harness-runtime-bin/",
    env!("DSH_ENGINE_VERSION"),
    "/json"
);
pub const NPM_DSH_PACKAGE: &str = "@deepseek-ai/dsh";

fn wheel_version() -> String {
    DSH_VERSION
        .replace("-rc.", "rc")
        .replace("-alpha.", "a")
        .replace("-beta.", "b")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlatformRuntimeTarget {
    pub wheel_tag: &'static str,
    pub binary_name: &'static str,
}

pub fn current_platform_target() -> Option<PlatformRuntimeTarget> {
    platform_target_for(std::env::consts::OS, std::env::consts::ARCH)
}

pub fn platform_target_for(os: &str, arch: &str) -> Option<PlatformRuntimeTarget> {
    match (os, arch) {
        ("windows", "x86_64") => Some(PlatformRuntimeTarget {
            wheel_tag: "win_amd64",
            binary_name: "deepseek-harness-sdk-runtime-win-x64.exe",
        }),
        ("macos", "aarch64") => Some(PlatformRuntimeTarget {
            wheel_tag: "macosx_14_0_arm64",
            binary_name: "deepseek-harness-sdk-runtime-macos-arm64",
        }),
        ("macos", "x86_64") => Some(PlatformRuntimeTarget {
            wheel_tag: "macosx_14_0_x86_64",
            binary_name: "deepseek-harness-sdk-runtime-macos-x64",
        }),
        ("linux" | "android", "x86_64") => Some(PlatformRuntimeTarget {
            wheel_tag: "manylinux_2_28_x86_64",
            binary_name: "deepseek-harness-sdk-runtime-linux-x64",
        }),
        ("linux" | "android", "aarch64") => Some(PlatformRuntimeTarget {
            wheel_tag: "manylinux_2_28_aarch64",
            binary_name: "deepseek-harness-sdk-runtime-linux-arm64",
        }),
        _ => None,
    }
}

pub fn managed_runtime_dir(dsh_home: &Path) -> PathBuf {
    dsh_home
        .join("dsh-runtimes")
        .join(format!("nsh-runtime-{DSH_VERSION}"))
}

pub fn android_glibc_dir(dsh_home: &Path) -> PathBuf {
    dsh_home.join("dsh-runtimes").join("android-glibc")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AndroidGlibcSpec {
    pub filename: &'static str,
    pub sha256: &'static str,
    pub lib_triplet: &'static str,
    pub loader_rel_path: &'static str,
}

pub fn android_glibc_spec(arch: &str) -> Option<AndroidGlibcSpec> {
    match arch {
        "x86_64" => Some(AndroidGlibcSpec {
            filename: "ubuntu-base-24.04.5-base-amd64.tar.gz",
            sha256: "e77b6f10c2590cef872b33ee9f635a0e3fd1f57fb074c0e52b5c7f56147a0c86",
            lib_triplet: "x86_64-linux-gnu",
            loader_rel_path: "usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2",
        }),
        "aarch64" => Some(AndroidGlibcSpec {
            filename: "ubuntu-base-24.04.5-base-arm64.tar.gz",
            sha256: "a91d5a93010193712d346d761372b7c9db6dfcf093893161c64ca107f05914f2",
            lib_triplet: "aarch64-linux-gnu",
            loader_rel_path: "usr/lib/aarch64-linux-gnu/ld-linux-aarch64.so.1",
        }),
        _ => None,
    }
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn should_keep_glibc_entry(rel: &str) -> bool {
    rel == "lib"
        || rel == "lib64"
        || rel.starts_with("usr/lib/")
        || rel.starts_with("lib/")
        || rel.starts_with("lib64/")
        || rel.starts_with("etc/")
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn extract_android_glibc_tar_gz(bytes: &[u8], dest_dir: &Path, loader_rel_path: &str) -> Result<()> {
    if let Some(parent) = dest_dir.parent() {
        fs::create_dir_all(parent)?;
    }
    let staging = dest_dir.with_file_name(format!("android-glibc-tmp-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&staging)?;

    let extract_result = (|| -> Result<()> {
        let gz = flate2::read::GzDecoder::new(bytes);
        let mut archive = tar::Archive::new(gz);
        archive.set_preserve_permissions(false);
        archive.set_preserve_ownerships(false);
        archive.set_unpack_xattrs(false);

        for entry_res in archive.entries()? {
            let mut entry = entry_res?;
            let entry_type = entry.header().entry_type();
            let raw_path = entry.path()?.into_owned();
            let mut clean = PathBuf::new();
            let mut unsafe_path = false;
            for comp in raw_path.components() {
                match comp {
                    std::path::Component::CurDir => {}
                    std::path::Component::Normal(part) => clean.push(part),
                    _ => {
                        unsafe_path = true;
                        break;
                    }
                }
            }
            if unsafe_path || clean.as_os_str().is_empty() {
                continue;
            }
            let rel = clean.to_string_lossy().replace('\\', "/");
            if !should_keep_glibc_entry(&rel) {
                continue;
            }
            let out_path = staging.join(&clean);
            if entry_type.is_dir() {
                fs::create_dir_all(&out_path)?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(&out_path, fs::Permissions::from_mode(0o755));
                }
            } else if entry_type.is_symlink() {
                #[cfg(unix)]
                if let Some(target) = entry.link_name()? {
                    if let Some(parent) = out_path.parent() {
                        fs::create_dir_all(parent)?;
                    }
                    let _ = fs::remove_file(&out_path);
                    let _ = std::os::unix::fs::symlink(target.as_ref(), &out_path);
                }
            } else if entry_type.is_hard_link() {
                if let Some(target) = entry.link_name()? {
                    let mut target_clean = PathBuf::new();
                    for comp in Path::new(target.as_ref()).components() {
                        if let std::path::Component::Normal(part) = comp {
                            target_clean.push(part);
                        }
                    }
                    let target_path = staging.join(target_clean);
                    if target_path.exists() {
                        if let Some(parent) = out_path.parent() {
                            fs::create_dir_all(parent)?;
                        }
                        let _ = fs::remove_file(&out_path);
                        let _ = fs::hard_link(&target_path, &out_path)
                            .or_else(|_| fs::copy(&target_path, &out_path).map(|_| ()));
                    }
                }
            } else if entry_type.is_file() {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut file = fs::File::create(&out_path)?;
                std::io::copy(&mut entry, &mut file)?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let file_name = out_path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or_default();
                    let mode = if file_name.starts_with("ld-linux") || file_name.contains(".so") {
                        0o755
                    } else {
                        0o644
                    };
                    let _ = fs::set_permissions(&out_path, fs::Permissions::from_mode(mode));
                }
            }
        }

        if !staging.join(loader_rel_path).exists() {
            bail!("glibc archive missing expected loader {loader_rel_path}");
        }
        if dest_dir.exists() {
            fs::remove_dir_all(dest_dir)?;
        }
        fs::rename(&staging, dest_dir)?;
        Ok(())
    })();

    if extract_result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    extract_result
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub async fn ensure_android_glibc(
    dsh_home: &Path,
    progress: &impl Fn(&str, u8, &str),
) -> Result<PathBuf> {
    let spec = android_glibc_spec(std::env::consts::ARCH)
        .ok_or_else(|| anyhow!("unsupported Android arch for glibc rootfs: {}", std::env::consts::ARCH))?;
    let rootfs = android_glibc_dir(dsh_home);
    let loader = rootfs.join(spec.loader_rel_path);
    if loader.exists() {
        return Ok(rootfs);
    }

    let mirrors = [
        format!(
            "https://mirrors.tuna.tsinghua.edu.cn/ubuntu-cdimage/ubuntu-base/releases/24.04/release/{}",
            spec.filename
        ),
        format!(
            "https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/{}",
            spec.filename
        ),
    ];

    let client = crate::environment::client(dsh_home, reqwest::Client::builder())
        .user_agent(format!("dsh-nsh/{}", crate::VERSION))
        .connect_timeout(std::time::Duration::from_secs(15))
        .read_timeout(std::time::Duration::from_secs(300))
        .build()?;

    let mut last_err = None;
    let mut downloaded = None;
    for url in &mirrors {
        progress("glibc-download", 12, "downloading Android glibc compatibility layer");
        match download_with_progress(&client, url, 12, 38, "glibc-download", "downloading Android glibc compatibility layer", progress).await {
            Ok(bytes) => {
                downloaded = Some(bytes);
                break;
            }
            Err(err) => {
                last_err = Some(err);
            }
        }
    }

    let bytes = downloaded.ok_or_else(|| {
        last_err.unwrap_or_else(|| anyhow!("failed to download Android glibc compatibility layer"))
    })?;
    progress("glibc-verify", 39, "verifying glibc archive checksum");
    verify_sha256(&bytes, spec.sha256)?;
    progress("glibc-extract", 40, "extracting glibc compatibility layer");
    extract_android_glibc_tar_gz(&bytes, &rootfs, spec.loader_rel_path)?;
    Ok(rootfs)
}

async fn download_with_progress(
    client: &reqwest::Client,
    url: &str,
    start_pct: u8,
    end_pct: u8,
    stage: &str,
    message: &str,
    progress: &impl Fn(&str, u8, &str),
) -> Result<Vec<u8>> {
    let resp = client.get(url).send().await?.error_for_status()?;
    let total = resp.content_length();
    let mut stream = resp.bytes_stream();
    let mut out = match total {
        Some(len) if len <= 512 * 1024 * 1024 => Vec::with_capacity(len as usize),
        _ => Vec::new(),
    };
    let mut last_pct = start_pct;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        out.extend_from_slice(&chunk);
        if let Some(len) = total
            && len > 0
        {
            let span = (end_pct.saturating_sub(start_pct)) as f64;
            let ratio = (out.len() as f64 / len as f64).clamp(0.0, 1.0);
            let pct = start_pct + (span * ratio).round() as u8;
            if pct > last_pct {
                last_pct = pct;
                progress(stage, pct, message);
            }
        }
    }
    Ok(out)
}

pub(crate) fn explicit_dsh() -> Option<PathBuf> {
    let path = PathBuf::from(std::env::var("DSH_BIN").ok()?.trim());
    path.is_file().then_some(path)
}

// Wheel builds may print the Python spelling (0.3.0rc2) of an npm semver.
pub(crate) fn engine_version(raw: &str) -> Option<Version> {
    let raw = raw.trim().trim_start_matches('v');
    if let Ok(version) = Version::parse(raw) {
        return Some(version);
    }
    for (suffix, tag) in [("rc", "rc"), ("a", "alpha"), ("b", "beta")] {
        if let Some((base, number)) = raw.rsplit_once(suffix)
            && Version::parse(base).is_ok_and(|v| v.pre.is_empty() && v.build.is_empty())
            && let Ok(number) = number.parse::<u64>()
        {
            return Version::parse(&format!("{base}-{tag}.{number}")).ok();
        }
    }
    None
}

// Only the final numeric component can vary: 0.3.x or 0.3.0-rc.x.
fn numbered_prerelease(version: &Version) -> Option<&str> {
    let (prefix, number) = version.pre.as_str().rsplit_once('.')?;
    number.bytes().all(|b| b.is_ascii_digit()).then_some(prefix)
}

fn prerelease_prefix(base: &Version) -> &str {
    numbered_prerelease(base).unwrap_or(base.pre.as_str())
}

fn engine_range(base: &Version) -> String {
    if base.pre.is_empty() {
        format!("{}.{}.x", base.major, base.minor)
    } else {
        format!(
            "{}.{}.{}-{}.x",
            base.major,
            base.minor,
            base.patch,
            prerelease_prefix(base)
        )
    }
}

pub(crate) fn same_engine_line(version: &Version, baseline: &Version) -> bool {
    if version.major != baseline.major || version.minor != baseline.minor {
        return false;
    }
    if baseline.pre.is_empty() {
        return version.pre.is_empty();
    }
    version.patch == baseline.patch
        && (version.pre == baseline.pre
            || numbered_prerelease(version) == Some(prerelease_prefix(baseline)))
}

pub(crate) fn baseline() -> Version {
    Version::parse(DSH_VERSION).expect("server/dsh-version.txt must contain a semver")
}

pub(crate) fn supported_engine(raw: &str) -> bool {
    engine_version(raw).is_some_and(|v| same_engine_line(&v, &baseline()))
}

impl crate::types::EngineMismatch {
    pub(crate) fn new(found: &DshBinaryInfo) -> Self {
        Self {
            installed: found.version.clone(),
            required: engine_range(&baseline()),
            baseline: DSH_VERSION.into(),
            explicit: found.source == "env:DSH_BIN",
        }
    }
}

pub(crate) fn updates_dir(home: &Path) -> PathBuf {
    home.join("dsh-runtimes/nsh-updates")
}

pub(crate) fn active_file(home: &Path) -> PathBuf {
    home.join("dsh-nsh/active-runtime")
}

pub(crate) fn active_selection(home: &Path) -> Option<String> {
    match fs::read_to_string(active_file(home)) {
        Ok(raw) => Some(raw),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            fs::read_to_string(updates_dir(home).join("active")).ok()
        }
        Err(_) => None,
    }
}

pub(crate) fn version_dir(home: &Path, version: &Version) -> PathBuf {
    managed_runtime_dir(home).with_file_name(format!("nsh-runtime-{version}"))
}

pub(crate) fn selected_update(home: &Path) -> Option<PathBuf> {
    use crate::runtime::managed;
    let raw = active_selection(home)?;
    // Bare version numbers are baseline consent. Older builds stored an update UUID.
    let (dir, installed) = if let Some(version) = raw.trim().strip_prefix("npm:") {
        let version = Version::parse(version).ok()?;
        let npm = version_dir(home, &version).join("npm");
        if managed::npm_version(&npm)? != version {
            return None;
        }
        (npm, version)
    } else {
        let npm = updates_dir(home).join(uuid::Uuid::parse_str(raw.trim()).ok()?.to_string());
        let installed = managed::npm_version(&npm)?;
        (npm, installed)
    };
    same_engine_line(&installed, &baseline()).then(|| dir.join(managed::ENTRY))
}

fn binary(path: &Path, home: &Path, source: &str) -> Option<DshBinaryInfo> {
    if !path.is_file() {
        return None;
    }
    let version = probe_dsh_version(path, home)
        .as_deref()
        .and_then(engine_version);
    Some(DshBinaryInfo {
        version: version.map(|v| v.to_string()),
        path: path.to_string_lossy().into_owned(),
        source: source.to_owned(),
    })
}

pub(crate) fn pinned_binary(path: &Path, home: &Path, source: &str) -> Option<DshBinaryInfo> {
    binary(path, home, source).filter(|info| info.version.as_deref() == Some(DSH_VERSION))
}

pub(crate) fn system_candidate(home: &Path) -> Option<DshBinaryInfo> {
    let mut seen = std::collections::HashSet::new();
    let private = home.join("dsh-runtimes");
    let paths = which::which_all_global("dsh")
        .into_iter()
        .flatten()
        .map(|path| (path, "path"))
        .chain(well_known_desktop_cli_paths().into_iter().map(|path| (path, "desktop-cli")));
    paths
        .filter(|(path, _)| path.is_absolute() && path.is_file() && !path.starts_with(&private))
        .filter(|(path, _)| {
            // Windows PATH can return DSH.CMD with a different case. Desktop's
            // generated PowerShell and cmd shims refer to the same executable.
            #[cfg(windows)]
            if path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("ps1"))
                && desktop_command(&path.with_extension("cmd")).is_some()
            {
                return false;
            }
            let mut key = path.clone();
            if cfg!(windows) {
                key.as_mut_os_string().make_ascii_lowercase();
            }
            seen.insert(key)
        })
        .find_map(|(path, source)| {
            let version = crate::tools::system_version(&path, build_dsh_command(&path, home))?;
            let version = engine_version(&version)?;
            same_engine_line(&version, &baseline()).then(|| DshBinaryInfo {
                path: path.to_string_lossy().into_owned(),
                source: source.to_owned(),
                version: Some(version.to_string()),
            })
        })
}

pub(crate) fn installed_candidate(home: &Path) -> Option<DshBinaryInfo> {
    selected_candidate(home, crate::environment::load(home).managed("DSH"), || {
        system_candidate(home)
    })
}

pub(crate) fn selected_candidate(
    home: &Path,
    managed: bool,
    system: impl FnOnce() -> Option<DshBinaryInfo>,
) -> Option<DshBinaryInfo> {
    if let Some(path) = explicit_dsh() {
        return binary(&path, home, "env:DSH_BIN");
    }
    if let Some(path) = selected_update(home) {
        return binary(&path, home, "managed-update");
    }

    if !managed && let Some(info) = system() {
        // Electron's V8 wire format can differ from the remote Node daemon.
        // Prefer the same CLI version under Node without changing the selected release.
        #[cfg(windows)]
        if desktop_command(Path::new(&info.path)).is_some()
            && let Some(native) = managed_candidate(home)
            && native.source == "managed-npm"
            && native.version == info.version
        {
            return Some(native);
        }
        return Some(info);
    }
    managed_candidate(home)
}

fn managed_candidate(home: &Path) -> Option<DshBinaryInfo> {
    if let Some(info) = detect_managed_binary(home, &managed_runtime_dir(home))
        && info.version.as_deref().is_some_and(supported_engine)
    {
        return Some(info);
    }
    if let Some(seed) = crate::offline::BUNDLE
        .as_ref()
        .and_then(|b| b.installed(home))
    {
        return Some(seed);
    }
    if active_selection(home).is_some_and(|choice| choice.trim() == DSH_VERSION) {
        return None;
    }
    if let Some(info) = detect_managed_binary(home, &home.join("dsh-runtimes/nsh-runtime"))
        && info.version.as_deref().is_some_and(supported_engine)
    {
        return Some(info);
    }
    // A baseline change can leave a previous versioned installation on disk.
    let mut previous: Vec<_> = fs::read_dir(home.join("dsh-runtimes"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let raw = name.to_str()?.strip_prefix("nsh-runtime-")?;
            let version = Version::parse(raw).ok()?;
            (raw != DSH_VERSION && supported_engine(raw)).then_some((version, entry.path()))
        })
        .collect();
    previous.sort_unstable_by(|a, b| b.0.cmp_precedence(&a.0));
    previous
        .iter()
        .filter_map(|(_, dir)| detect_managed_binary(home, dir))
        .find(|info| info.version.as_deref().is_some_and(supported_engine))
}

pub fn detect_dsh(home: &Path) -> Option<DshBinaryInfo> {
    installed_candidate(home).filter(|info| info.version.as_deref().is_some_and(supported_engine))
}

fn detect_managed_binary(home: &Path, dir: &Path) -> Option<DshBinaryInfo> {
    if let Some(target) = current_platform_target()
        && let Some(info) = binary(&dir.join(target.binary_name), home, "managed-wheel")
    {
        return Some(info);
    }
    let npm_dir = dir.join("npm");
    if npm_dir.join(npm::INCOMPLETE).exists() {
        return None;
    }
    npm::binary(home, &npm_dir)
}

pub fn well_known_desktop_cli_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    #[cfg(windows)]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let base = PathBuf::from(local);
            paths.push(
                base.join("deepseek-harness")
                    .join("bin")
                    .join("dsh.cmd"),
            );
            paths.push(
                base.join("deepseek-harness")
                    .join("bin")
                    .join("dsh.ps1"),
            );
            paths.push(
                base.join("Programs")
                    .join("DeepSeek Harness")
                    .join("resources")
                    .join("runtime")
                    .join("cli")
                    .join("bin")
                    .join("dsh.cmd"),
            );
        }
    }
    #[cfg(target_os = "macos")]
    {
        paths.push(PathBuf::from("/usr/local/bin/dsh"));
        paths.push(PathBuf::from(
            "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh",
        ));
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(home) = dirs::home_dir() {
            paths.push(home.join(".local").join("bin").join("dsh"));
        }
    }
    paths
}

pub fn probe_dsh_version(binary: &Path, home: &Path) -> Option<String> {
    let output = build_dsh_command(binary, home).arg("--version").output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if text.is_empty() { None } else { Some(text) }
}

// The Desktop-generated Windows shim assigns DSH_HOME unconditionally and
// leaves the actual server behind when cmd.exe is stopped. Invoke its installed
// CLI entry directly, without executing or modifying any of the shim script.
#[cfg(windows)]
fn desktop_command(binary: &Path) -> Option<Command> {
    if !binary.file_name()?.eq_ignore_ascii_case("dsh.cmd") { return None; }
    let script = fs::read_to_string(binary).ok()?;
    if !script.contains("DeepSeek Harness Desktop - dsh command shim") { return None; }
    let setting = |key: &str| script.lines().find_map(|line| line.strip_prefix(key)?.strip_suffix('"'));
    let node = setting("set \"NODE_BIN=")?;
    let entry = setting("set \"DSH_BIN=")?;
    let mut cmd = background_command(node);
    cmd.env("ELECTRON_RUN_AS_NODE", "1").env_remove("ELECTRON_NO_ASAR")
       .env("DSH_TELEMETRY_DISABLED", "1")
       .arg("--require").arg(binary.parent()?.join("asar-native.cjs"))
       .arg("--use-system-ca").arg(entry);
    Some(cmd)
}

// Background probes and the supervised DSH process must not allocate a Windows console.
pub(crate) fn background_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        let mut command = command;
        command.creation_flags(CREATE_NO_WINDOW);
        command
    }
    #[cfg(not(windows))]
    command
}

pub(crate) fn runtime_command(binary: &Path, home: &Path) -> Command {
    #[cfg(target_os = "android")]
    if let Some(spec) = android_glibc_spec(std::env::consts::ARCH) {
        let rootfs = android_glibc_dir(home);
        let loader = rootfs.join(spec.loader_rel_path);
        if loader.exists() {
            let libraries = [
                rootfs.join("usr/lib").join(spec.lib_triplet),
                rootfs.join("lib").join(spec.lib_triplet),
                rootfs.join("usr/lib"),
                rootfs.join("lib"),
            ];
            let mut cmd = background_command(loader);
            let paths = libraries.map(|path| path.to_string_lossy().into_owned());
            cmd.arg("--library-path").arg(paths.join(":")).arg(binary);
            cmd.env_remove("LD_LIBRARY_PATH").env_remove("LD_PRELOAD");
            let home_dir = home.join("home");
            let tmp_dir = home.join("tmp");
            let _ = fs::create_dir_all(&home_dir);
            let _ = fs::create_dir_all(&tmp_dir);
            cmd.env("HOME", home_dir).env("TMPDIR", tmp_dir);
            cmd.env("SSL_CERT_DIR", "/system/etc/security/cacerts");
            return cmd;
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = home;
    background_command(binary)
}

pub fn build_dsh_command(binary: &Path, home: &Path) -> Command {
    if binary.ends_with("node_modules/@deepseek-ai/dsh/lib/bin.js") {
        let mut command = runtime_command(&crate::tools::node(home), home);
        command.arg(binary);
        return command;
    }
    #[cfg(windows)]
    {
        if let Some(command) = desktop_command(binary) { return command; }
        let ext = binary
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if ext == "ps1" {
            let mut cmd = background_command("powershell");
            cmd.args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                &binary.to_string_lossy(),
            ]);
            return cmd;
        }
        if ext == "cmd" || ext == "bat" {
            let mut cmd = background_command("cmd");
            cmd.args(["/C", &binary.to_string_lossy()]);
            return cmd;
        }
    }
    runtime_command(binary, home)
}

pub fn node_version_supported(version_str: &str) -> bool {
    let cleaned = version_str.trim().trim_start_matches('v');
    let Ok(v) = Version::parse(cleaned) else {
        return false;
    };
    let min_24 = Version::new(24, 22, 3);
    let max_24 = Version::new(25, 0, 0);
    let min_26 = Version::new(26, 13, 1);
    (v >= min_24 && v < max_24) || v >= min_26
}

#[derive(Debug, Deserialize)]
struct PypiResponse {
    info: PypiInfo,
    urls: Vec<PypiFile>,
}

#[derive(Debug, Deserialize)]
struct PypiInfo {
    version: String,
}

#[derive(Debug, Deserialize)]
struct PypiFile {
    filename: String,
    url: String,
    digests: PypiDigests,
}

#[derive(Debug, Deserialize)]
struct PypiDigests {
    sha256: String,
}

pub async fn ensure_dsh_installed(
    dsh_home: &Path,
    progress: impl Fn(&str, u8, &str),
) -> Result<DshBinaryInfo> {
    #[cfg(target_os = "android")]
    {
        progress("detect", 5, "preparing Android runtime environment");
        ensure_android_glibc(dsh_home, &progress).await?;
    }
    if let Some(found) = installed_candidate(dsh_home) {
        if found.version.as_deref().is_some_and(supported_engine) {
            return Ok(found);
        }
        bail!(crate::types::EngineMismatch::new(&found));
    }
    install_managed_dsh(dsh_home, progress).await
}

pub(crate) async fn ensure_managed_dsh(home: &Path) -> Result<DshBinaryInfo> {
    if let Some(info) = managed_candidate(home) {
        return Ok(info);
    }
    install_managed_dsh(home, |_, _, _| {}).await
}

async fn install_managed_dsh(
    dsh_home: &Path,
    progress: impl Fn(&str, u8, &str),
) -> Result<DshBinaryInfo> {
    let _lease = crate::runtime::managed::lease(dsh_home, &managed_runtime_dir(dsh_home))?;
    if let Some(bundle) = &crate::offline::BUNDLE {
        progress("extract", 50, "installing bundled DSH runtime");
        return bundle.install(dsh_home).await;
    }
    if let Some(target) = current_platform_target() {
        match install_pinned_wheel(&target, dsh_home, &progress).await {
            Ok(info) => return Ok(info),
            Err(_) => progress("fallback", 45, "standalone wheel unavailable; trying npm"),
        }
    }
    npm::install(dsh_home, &progress).await
}

async fn install_pinned_wheel(
    target: &PlatformRuntimeTarget,
    dsh_home: &Path,
    progress: &impl Fn(&str, u8, &str),
) -> Result<DshBinaryInfo> {
    let info = install_from_pypi_json(PYPI_RUNTIME_JSON_URL, target, dsh_home, progress).await?;
    let verified = pinned_binary(Path::new(&info.path), dsh_home, &info.source)
        .with_context(|| format!("expected DSH {DSH_VERSION} after wheel extraction"))?;
    progress("ready", 100, "dsh runtime installed");
    Ok(verified)
}

async fn install_from_pypi_json(
    metadata_url: &str,
    target: &PlatformRuntimeTarget,
    dsh_home: &Path,
    progress: &impl Fn(&str, u8, &str),
) -> Result<DshBinaryInfo> {
    let client = crate::environment::client(dsh_home, reqwest::Client::builder())
        .user_agent(format!("dsh-nsh/{}", crate::VERSION))
        .connect_timeout(std::time::Duration::from_secs(15))
        .read_timeout(std::time::Duration::from_secs(300))
        .build()?;

    progress("metadata", 41, "fetching deepseek-harness-runtime-bin manifest");
    let meta: PypiResponse = client
        .get(metadata_url)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let wheel_version = wheel_version();
    if meta.info.version != wheel_version {
        bail!(
            "unexpected DSH version {}, expected {wheel_version}",
            meta.info.version
        );
    }
    let filename = format!(
        "deepseek_harness_runtime_bin-{wheel_version}-py3-none-{}.whl",
        target.wheel_tag
    );
    let wheel = meta
        .urls
        .iter()
        .find(|u| u.filename == filename)
        .ok_or_else(|| anyhow!("no wheel published for tag {}", target.wheel_tag))?;

    progress("download", 42, "downloading standalone DSH runtime");
    let bytes = download_with_progress(
        &client,
        &wheel.url,
        42,
        78,
        "download",
        "downloading standalone DSH runtime",
        progress,
    )
    .await?;

    progress("verify", 80, "verifying SHA-256 digest");
    verify_sha256(&bytes, &wheel.digests.sha256)?;

    progress("extract", 85, "extracting standalone dsh runtime");
    let dest = managed_runtime_dir(dsh_home);
    let binary = extract_runtime_wheel(&bytes, &dest, target.binary_name)?;

    Ok(DshBinaryInfo {
        path: binary.to_string_lossy().into_owned(),
        source: "managed-wheel".to_owned(),
        version: Some(DSH_VERSION.to_owned()),
    })
}

pub fn verify_sha256(bytes: &[u8], expected_hex: &str) -> Result<()> {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let actual = format!("{:x}", hasher.finalize());
    if actual != expected_hex.trim().to_ascii_lowercase() {
        bail!("SHA-256 mismatch: expected {expected_hex}, got {actual}");
    }
    Ok(())
}

pub fn extract_runtime_wheel(
    wheel_bytes: &[u8],
    dest_dir: &Path,
    binary_name: &str,
) -> Result<PathBuf> {
    let staging = dest_dir.with_file_name(format!("nsh-runtime-tmp-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(staging.parent().context("missing runtime parent")?)?;
    fs::create_dir(&staging)?;
    let result = unpack_wheel(wheel_bytes, &staging, binary_name).and_then(|()| {
        if dest_dir.exists() {
            fs::remove_dir_all(dest_dir)?;
        }
        fs::rename(&staging, dest_dir)?;
        Ok(dest_dir.join(binary_name))
    });
    if result.is_err() {
        let _ = fs::remove_dir_all(staging);
    }
    result
}

fn unpack_wheel(wheel_bytes: &[u8], staging: &Path, binary_name: &str) -> Result<()> {
    let cursor = std::io::Cursor::new(wheel_bytes);
    let mut archive = zip::ZipArchive::new(cursor).context("invalid wheel archive")?;

    let prefix = "deepseek_harness_runtime/runtime/";
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let name = entry.name().to_owned();
        if !name.starts_with(prefix) || entry.is_dir() {
            continue;
        }
        let rel = &name[prefix.len()..];
        if !entry.is_file()
            || rel.contains([':', '\\'])
            || rel.split('/').any(|part| matches!(part, "" | "." | ".."))
        {
            bail!("unsafe archive entry path: {name}");
        }
        let out_path = staging.join(rel);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        std::io::copy(&mut entry, &mut fs::File::create_new(&out_path)?)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let file_name = out_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or_default();
            if file_name == binary_name
                || file_name.ends_with("-rg")
                || file_name.ends_with("-spawn-helper")
            {
                fs::set_permissions(&out_path, fs::Permissions::from_mode(0o755))?;
            }
        }
    }
    if !staging.join(binary_name).is_file() {
        bail!("wheel missing expected binary {binary_name}");
    }
    Ok(())
}

pub fn extract_tar_gz_bytes(bytes: &[u8], dest_dir: &Path) -> Result<()> {
    let gz = flate2::read::GzDecoder::new(bytes);
    let mut archive = tar::Archive::new(gz);
    archive.unpack(dest_dir)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Router, routing::get};
    use std::io::Write;
    use tempfile::tempdir;
    use zip::write::SimpleFileOptions;

    #[test]
    fn only_the_last_numeric_component_can_vary() {
        for (base, range, accepted, rejected) in [
            ("0.3.0", "0.3.x", "0.3.7", "0.4.0"),
            ("0.3.2", "0.3.x", "0.3.0+build", "0.3.2-rc.1"),
            ("0.3.0-rc", "0.3.0-rc.x", "v0.3.0rc1", "0.3.1-rc.1"),
            ("0.3.0-rc.2", "0.3.0-rc.x", "0.3.0-rc.5", "0.3.0-rc.5.1"),
            ("0.3.0-rc.2", "0.3.0-rc.x", "0.3.0-rc.1", "0.3.0-rc.next"),
            ("0.3.0-alpha.1", "0.3.0-alpha.x", "0.3.0a7", "0.3.0-rc.1"),
            ("0.3.2-rc.2", "0.3.2-rc.x", "0.3.2rc1", "0.3.2"),
        ] {
            let baseline = Version::parse(base).unwrap();
            assert_eq!(engine_range(&baseline), range);
            let matches = |raw| same_engine_line(&engine_version(raw).unwrap(), &baseline);
            assert!(matches(accepted), "{accepted} should match {range}");
            assert!(!matches(rejected), "{rejected} should not match {range}");
        }
        assert!(engine_version("not a version").is_none());
    }

    #[test]
    fn validates_supported_node_versions() {
        assert!(node_version_supported("v24.24.0"));
        assert!(node_version_supported("24.22.3"));
        assert!(node_version_supported("v26.13.1"));
        assert!(!node_version_supported("v22.14.0"));
        assert!(!node_version_supported("v25.1.0"));
    }

    #[test]
    fn maps_supported_platform_targets() {
        assert_eq!(
            platform_target_for("windows", "x86_64").unwrap().wheel_tag,
            "win_amd64"
        );
        assert_eq!(
            platform_target_for("macos", "aarch64").unwrap().wheel_tag,
            "macosx_14_0_arm64"
        );
        assert_eq!(
            platform_target_for("linux", "x86_64").unwrap().wheel_tag,
            "manylinux_2_28_x86_64"
        );
        assert_eq!(
            platform_target_for("android", "x86_64").unwrap().wheel_tag,
            "manylinux_2_28_x86_64"
        );
        assert_eq!(
            platform_target_for("android", "x86_64").unwrap().binary_name,
            "deepseek-harness-sdk-runtime-linux-x64"
        );
        assert_eq!(
            platform_target_for("android", "aarch64").unwrap().wheel_tag,
            "manylinux_2_28_aarch64"
        );
        assert_eq!(
            platform_target_for("android", "aarch64").unwrap().binary_name,
            "deepseek-harness-sdk-runtime-linux-arm64"
        );
        assert!(platform_target_for("windows", "aarch64").is_none());
    }

    #[test]
    fn maps_android_glibc_specs() {
        let x64 = android_glibc_spec("x86_64").unwrap();
        assert_eq!(x64.filename, "ubuntu-base-24.04.5-base-amd64.tar.gz");
        assert_eq!(x64.lib_triplet, "x86_64-linux-gnu");
        assert_eq!(
            x64.loader_rel_path,
            "usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2"
        );
        let arm64 = android_glibc_spec("aarch64").unwrap();
        assert_eq!(arm64.filename, "ubuntu-base-24.04.5-base-arm64.tar.gz");
        assert_eq!(arm64.lib_triplet, "aarch64-linux-gnu");
        assert_eq!(
            arm64.loader_rel_path,
            "usr/lib/aarch64-linux-gnu/ld-linux-aarch64.so.1"
        );
        assert!(android_glibc_spec("riscv64").is_none());
    }

    #[test]
    fn wheel_rejects_links_and_unsafe_paths_without_replacing_existing_files() -> Result<()> {
        let home = tempdir()?;
        let dest = home.path().join("runtime");
        fs::create_dir(&dest)?;
        fs::write(dest.join("dsh"), b"existing")?;
        for name in ["../outside", "C:outside", "dir\\outside", "link"] {
            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
            let opts = SimpleFileOptions::default();
            zip.start_file("deepseek_harness_runtime/runtime/dsh", opts)?;
            zip.write_all(b"new")?;
            let path = format!("deepseek_harness_runtime/runtime/{name}");
            if name == "link" {
                zip.add_symlink(path, "../outside", opts)?;
            } else {
                zip.start_file(path, opts)?;
            }
            let wheel = zip.finish()?.into_inner();
            assert!(extract_runtime_wheel(&wheel, &dest, "dsh").is_err());
            assert_eq!(fs::read(dest.join("dsh"))?, b"existing");
            assert_eq!(fs::read_dir(home.path())?.count(), 1);
        }
        Ok(())
    }

    #[tokio::test]
    async fn downloads_verifies_and_extracts_wheel() {
        let mut wheel_buf = Vec::new();
        {
            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut wheel_buf));
            zip.start_file(
                "deepseek_harness_runtime/runtime/deepseek-harness-sdk-runtime-win-x64.exe",
                SimpleFileOptions::default(),
            )
            .unwrap();
            zip.write_all(b"fake-dsh-binary").unwrap();
            zip.finish().unwrap();
        }
        let mut hasher = Sha256::new();
        hasher.update(&wheel_buf);
        let digest = format!("{:x}", hasher.finalize());

        let wheel_bytes = wheel_buf.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let wheel_url = format!("http://{addr}/runtime.whl");
        let meta_json = serde_json::json!({
            "info": { "version": wheel_version() },
            "urls": [{
                "filename": format!("deepseek_harness_runtime_bin-{}-py3-none-win_amd64.whl", wheel_version()),
                "url": wheel_url,
                "digests": { "sha256": digest }
            }]
        });

        let mut invalid_meta = meta_json.clone();
        invalid_meta["urls"][0]["digests"]["sha256"] = serde_json::json!("0000");
        let mut wrong_version = meta_json.clone();
        wrong_version["info"]["version"] = serde_json::json!("9.9.9");
        let app = Router::new()
            .route(
                "/wrong-version.json",
                get(move || async move { axum::Json(wrong_version) }),
            )
            .route(
                "/invalid.json",
                get(move || {
                    let body = invalid_meta.clone();
                    async move { axum::Json(body) }
                }),
            )
            .route(
                "/meta.json",
                get(move || {
                    let body = meta_json.clone();
                    async move { axum::Json(body) }
                }),
            )
            .route(
                "/runtime.whl",
                get(move || {
                    let data = wheel_bytes.clone();
                    async move { data }
                }),
            );
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let dir = tempdir().unwrap();
        let target = platform_target_for("windows", "x86_64").unwrap();
        let error = install_from_pypi_json(
            &format!("http://{addr}/wrong-version.json"),
            &target,
            dir.path(),
            &|_, _, _| {},
        )
        .await
        .unwrap_err();
        assert!(error.to_string().contains("unexpected DSH version"));
        assert!(!managed_runtime_dir(dir.path()).exists());
        let error = install_from_pypi_json(
            &format!("http://{addr}/invalid.json"),
            &target,
            dir.path(),
            &|_, _, _| {},
        )
        .await
        .unwrap_err();
        assert!(error.to_string().contains("SHA-256 mismatch"));
        assert!(!managed_runtime_dir(dir.path()).exists());

        let info = install_from_pypi_json(
            &format!("http://{addr}/meta.json"),
            &target,
            dir.path(),
            &|_, _, _| {},
        )
        .await
        .unwrap();

        assert_eq!(info.source, "managed-wheel");
        assert_eq!(info.version.as_deref(), Some(DSH_VERSION));
        assert!(Path::new(&info.path).exists());
        assert_eq!(fs::read(&info.path).unwrap(), b"fake-dsh-binary");

        assert!(verify_sha256(&wheel_buf, "0000").is_err());
        server.abort();
    }
}

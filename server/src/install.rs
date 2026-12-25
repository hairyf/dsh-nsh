use crate::types::DshBinaryInfo;
use anyhow::{Context, Result, anyhow, bail};
use semver::Version;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

pub const PYPI_RUNTIME_JSON_URL: &str = "https://pypi.org/pypi/deepseek-harness-runtime-bin/json";
pub const NPM_DSH_PACKAGE: &str = "@deepseek-ai/dsh";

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
        ("linux", "x86_64") => Some(PlatformRuntimeTarget {
            wheel_tag: "manylinux_2_28_x86_64",
            binary_name: "deepseek-harness-sdk-runtime-linux-x64",
        }),
        ("linux", "aarch64") => Some(PlatformRuntimeTarget {
            wheel_tag: "manylinux_2_28_aarch64",
            binary_name: "deepseek-harness-sdk-runtime-linux-arm64",
        }),
        _ => None,
    }
}

pub fn managed_runtime_dir(dsh_home: &Path) -> PathBuf {
    dsh_home.join("dsh-runtimes").join("nsh-runtime")
}

pub fn detect_dsh(dsh_home: &Path) -> Option<DshBinaryInfo> {
    if let Ok(explicit) = std::env::var("DSH_BIN")
        && !explicit.trim().is_empty()
    {
        let path = PathBuf::from(explicit.trim());
        if path.exists() {
            return Some(DshBinaryInfo {
                version: probe_dsh_version(&path),
                path: path.to_string_lossy().into_owned(),
                source: "env:DSH_BIN".to_owned(),
            });
        }
    }

    if let Ok(found) = which::which("dsh") {
        return Some(DshBinaryInfo {
            version: probe_dsh_version(&found),
            path: found.to_string_lossy().into_owned(),
            source: "path".to_owned(),
        });
    }

    if let Some(managed) = detect_managed_binary(dsh_home) {
        return Some(managed);
    }

    for candidate in well_known_desktop_cli_paths() {
        if candidate.exists() {
            return Some(DshBinaryInfo {
                version: probe_dsh_version(&candidate),
                path: candidate.to_string_lossy().into_owned(),
                source: "desktop-cli".to_owned(),
            });
        }
    }

    None
}

fn detect_managed_binary(dsh_home: &Path) -> Option<DshBinaryInfo> {
    let dir = managed_runtime_dir(dsh_home);
    if let Some(target) = current_platform_target() {
        let bin = dir.join(target.binary_name);
        if bin.exists() {
            return Some(DshBinaryInfo {
                version: probe_dsh_version(&bin),
                path: bin.to_string_lossy().into_owned(),
                source: "managed-wheel".to_owned(),
            });
        }
    }
    let npm_bin = if cfg!(windows) {
        dir.join("npm").join("node_modules").join(".bin").join("dsh.cmd")
    } else {
        dir.join("npm").join("node_modules").join(".bin").join("dsh")
    };
    if npm_bin.exists() {
        return Some(DshBinaryInfo {
            version: probe_dsh_version(&npm_bin),
            path: npm_bin.to_string_lossy().into_owned(),
            source: "managed-npm".to_owned(),
        });
    }
    None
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

pub fn probe_dsh_version(binary: &Path) -> Option<String> {
    let output = build_dsh_command(binary).arg("--version").output().ok()?;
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
    let mut cmd = Command::new(node);
    cmd.env("ELECTRON_RUN_AS_NODE", "1").env_remove("ELECTRON_NO_ASAR")
       .env("DSH_TELEMETRY_DISABLED", "1")
       .arg("--require").arg(binary.parent()?.join("asar-native.cjs"))
       .arg("--use-system-ca").arg(entry);
    Some(cmd)
}

pub fn build_dsh_command(binary: &Path) -> Command {
    #[cfg(windows)]
    {
        if let Some(command) = desktop_command(binary) { return command; }
        let ext = binary
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if ext == "ps1" {
            let mut cmd = Command::new("powershell");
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
            let mut cmd = Command::new("cmd");
            cmd.args(["/C", &binary.to_string_lossy()]);
            return cmd;
        }
    }
    Command::new(binary)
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
    if let Some(found) = detect_dsh(dsh_home) {
        return Ok(found);
    }

    progress("detect", 10, "dsh runtime not found locally; resolving official release");

    if let Some(target) = current_platform_target() {
        match install_from_pypi_json(PYPI_RUNTIME_JSON_URL, &target, dsh_home, &progress).await {
            Ok(info) => return Ok(info),
            Err(_) => {
                progress(
                    "fallback",
                    45,
                    "standalone wheel installation failed; trying npm fallback",
                );
            }
        }
    }

    install_from_npm(dsh_home, &progress)
}

pub async fn install_from_pypi_json(
    metadata_url: &str,
    target: &PlatformRuntimeTarget,
    dsh_home: &Path,
    progress: &impl Fn(&str, u8, &str),
) -> Result<DshBinaryInfo> {
    let client = reqwest::Client::builder()
        .user_agent(format!("dsh-nsh/{}", crate::VERSION))
        .connect_timeout(std::time::Duration::from_secs(15))
        .read_timeout(std::time::Duration::from_secs(60))
        .build()?;

    progress("metadata", 20, "fetching deepseek-harness-runtime-bin manifest");
    let meta: PypiResponse = client
        .get(metadata_url)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let expected_suffix = format!("-{}.whl", target.wheel_tag);
    let wheel = meta
        .urls
        .iter()
        .find(|u| u.filename.ends_with(&expected_suffix))
        .ok_or_else(|| anyhow!("no wheel published for tag {}", target.wheel_tag))?;

    progress("download", 40, "downloading standalone DSH runtime");
    let bytes = client
        .get(&wheel.url)
        .send()
        .await?
        .error_for_status()?
        .bytes()
        .await?;

    progress("verify", 75, "verifying SHA-256 digest");
    verify_sha256(&bytes, &wheel.digests.sha256)?;

    progress("extract", 85, "extracting standalone dsh runtime");
    let dest = managed_runtime_dir(dsh_home);
    let binary = extract_runtime_wheel(&bytes, &dest, target.binary_name)?;

    progress("ready", 100, "dsh runtime installed");
    Ok(DshBinaryInfo {
        path: binary.to_string_lossy().into_owned(),
        source: "managed-wheel".to_owned(),
        version: Some(meta.info.version),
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
    fs::create_dir_all(dest_dir)?;
    let staging = dest_dir.with_file_name(format!("nsh-runtime-tmp-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&staging)?;

    let cursor = std::io::Cursor::new(wheel_bytes);
    let mut archive = zip::ZipArchive::new(cursor).context("invalid wheel archive")?;

    let prefix = "deepseek_harness_runtime/runtime/";
    let mut extracted_count = 0usize;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let name = entry.name().to_owned();
        if !name.starts_with(prefix) || entry.is_dir() {
            continue;
        }
        let rel = &name[prefix.len()..];
        if rel.is_empty() || rel.contains("..") || Path::new(rel).is_absolute() {
            bail!("unsafe archive entry path: {name}");
        }
        let out_path = staging.join(rel);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf)?;
        let mut file = fs::File::create(&out_path)?;
        file.write_all(&buf)?;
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
        extracted_count += 1;
    }

    if extracted_count == 0 {
        let _ = fs::remove_dir_all(&staging);
        bail!("wheel did not contain {prefix}");
    }

    let expected_staged = staging.join(binary_name);
    if !expected_staged.exists() {
        let _ = fs::remove_dir_all(&staging);
        bail!("wheel missing expected binary {binary_name}");
    }

    if dest_dir.exists() {
        fs::remove_dir_all(dest_dir)?;
    }
    fs::rename(&staging, dest_dir)?;
    Ok(dest_dir.join(binary_name))
}

fn install_from_npm(
    dsh_home: &Path,
    progress: &impl Fn(&str, u8, &str),
) -> Result<DshBinaryInfo> {
    let node_out = Command::new("node")
        .arg("--version")
        .output()
        .context("node not found for npm fallback")?;
    let node_ver = String::from_utf8_lossy(&node_out.stdout);
    if !node_version_supported(&node_ver) {
        bail!(
            "unsupported node version {} (requires ^24.22.3 or >=26.13.1)",
            node_ver.trim()
        );
    }

    let npm_dir = managed_runtime_dir(dsh_home).join("npm");
    fs::create_dir_all(&npm_dir)?;
    progress("npm", 65, "installing @deepseek-ai/dsh via npm");

    let npm_cmd = if cfg!(windows) { "npm.cmd" } else { "npm" };
    let status = Command::new(npm_cmd)
        .args([
            "install",
            "--no-audit",
            "--no-fund",
            "--prefix",
            &npm_dir.to_string_lossy(),
            NPM_DSH_PACKAGE,
        ])
        .status()
        .context("failed to run npm install")?;
    if !status.success() {
        bail!("npm install @deepseek-ai/dsh failed with {status}");
    }

    detect_managed_binary(dsh_home)
        .ok_or_else(|| anyhow!("npm install completed but dsh binary was not found"))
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
    use tempfile::tempdir;
    use zip::write::SimpleFileOptions;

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
        assert!(platform_target_for("windows", "aarch64").is_none());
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
            "info": { "version": "0.4.0a1" },
            "urls": [{
                "filename": "deepseek_harness_runtime_bin-0.4.0a1-py3-none-win_amd64.whl",
                "url": wheel_url,
                "digests": { "sha256": digest }
            }]
        });

        let mut invalid_meta = meta_json.clone();
        invalid_meta["urls"][0]["digests"]["sha256"] = serde_json::json!("0000");
        let app = Router::new()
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
        assert_eq!(info.version.as_deref(), Some("0.4.0a1"));
        assert!(Path::new(&info.path).exists());
        assert_eq!(fs::read(&info.path).unwrap(), b"fake-dsh-binary");

        assert!(verify_sha256(&wheel_buf, "0000").is_err());
        server.abort();
    }
}

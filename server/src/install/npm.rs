use super::{DSH_VERSION, DshBinaryInfo, NPM_DSH_PACKAGE, managed_runtime_dir};
use crate::environment::{InstallSource, MIRROR, OFFICIAL};
use anyhow::{Context, Result, bail};
use std::{fs, path::Path, process::Stdio, time::Duration};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::time::{Instant, timeout};

pub(super) const INCOMPLETE: &str = ".nsh-installing";
const INSTALLING: &str = "installing @deepseek-ai/dsh via npm";
const RESOLVING: &str = "resolving @deepseek-ai/dsh dependencies";

// The launch supervisor can publish just this classification, never an npm
// error line, registry URL, child environment, or path from an I/O error.
#[derive(Debug)]
pub(crate) struct NpmFailure(&'static str);

impl std::fmt::Display for NpmFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "npm install failed ({})", self.0)
    }
}
impl std::error::Error for NpmFailure {}

fn safe_code(code: &str) -> Option<&'static str> {
    [
        "ETIMEDOUT",
        "ESOCKETTIMEDOUT",
        "FETCH_ERROR",
        "EAI_AGAIN",
        "ENOTFOUND",
        "ENETUNREACH",
        "ECONNRESET",
        "ECONNREFUSED",
        "ECONNABORTED",
        "EHOSTUNREACH",
        "CERT_HAS_EXPIRED",
        "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
        "SELF_SIGNED_CERT_IN_CHAIN",
        "EINTEGRITY",
        "EPERM",
        "EACCES",
        "ENOSPC",
        "ETARGET",
        "ENOVERSIONS",
        "E401",
        "E403",
        "E404",
        "E429",
        "E500",
        "E502",
        "E503",
        "E504",
    ]
    .into_iter()
    .find(|value| *value == code)
}

async fn configured_registry(home: &Path, dir: &Path) -> &'static str {
    let Ok(command) = crate::tools::npm_command(home).await else {
        return "configured";
    };
    let result = timeout(
        Duration::from_secs(5),
        tokio::process::Command::from(command)
            .current_dir(dir)
            .args(["config", "get", "registry"])
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await;
    if let Ok(Ok(output)) = result
        && output.status.success()
    {
        return match String::from_utf8_lossy(&output.stdout)
            .trim()
            .trim_end_matches('/')
        {
            OFFICIAL => "npm",
            MIRROR => "npmmirror",
            _ => "configured",
        };
    }
    "configured"
}

pub(super) fn binary(home: &Path, dir: &Path) -> Option<DshBinaryInfo> {
    let mut entry = dir.join("node_modules/@deepseek-ai/dsh/lib/bin.js");
    if !entry.exists() {
        let shim = if cfg!(windows) { "dsh.cmd" } else { "dsh" };
        entry = dir.join("node_modules/.bin").join(shim);
    }
    super::binary(&entry, home, "managed-npm")
}

pub(super) async fn install(
    home: &Path,
    source: InstallSource,
    progress: &impl Fn(&str, u8, &str),
) -> Result<DshBinaryInfo> {
    let origin = match source {
        InstallSource::Auto => "configured",
        InstallSource::Npm => "npm",
        InstallSource::Npmmirror => "npmmirror",
    };
    progress("npm-source", 0, origin);
    let dir = managed_runtime_dir(home).join("npm");
    let mut command = crate::tools::npm_command(home)
        .await
        .map_err(|_| NpmFailure("NPM_UNAVAILABLE"))?;
    fs::create_dir_all(&dir)?;
    if source == InstallSource::Auto {
        progress("npm-source", 0, configured_registry(home, &dir).await);
    }
    command.arg("install");
    source.configure(&mut command);
    let mut npm = tokio::process::Command::from(command);
    npm.current_dir(&dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .args([
            "--prefix",
            ".",
            "--no-audit",
            "--no-fund",
            "--ignore-scripts",
            "--global=false",
            "--save-exact",
            "--no-color",
            "--no-progress",
            "--loglevel=http",
            "--timing",
            "--prefer-offline",
        ])
        .arg(format!("{NPM_DSH_PACKAGE}@{DSH_VERSION}"));

    // npm can unpack bin.js before the rest of its dependencies. A killed install must be retried.
    let marker = dir.join(INCOMPLETE);
    let lock = fs::File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(&marker)?;
    fs2::FileExt::try_lock_exclusive(&lock).context("DSH installation already in progress")?;
    timeout(Duration::from_secs(600), run(&mut npm, progress))
        .await
        .map_err(|_| NpmFailure("ETIMEDOUT"))??;
    progress("npm-verify", 0, "verifying DSH version");
    let info = binary(home, &dir)
        .filter(|info| info.version.as_deref() == Some(DSH_VERSION))
        .ok_or(NpmFailure("VERSION_MISMATCH"))?;
    fs::remove_file(marker)?;
    Ok(info)
}

async fn run(npm: &mut tokio::process::Command, progress: &impl Fn(&str, u8, &str)) -> Result<()> {
    let mut refreshed = false;
    loop {
        progress("npm-resolve", 0, RESOLVING);
        let mut child = npm.spawn().map_err(|_| NpmFailure("NPM_UNAVAILABLE"))?;
        #[cfg(windows)]
        let _job = {
            let handle = child.raw_handle().context("missing npm handle")?;
            // SAFETY: child owns this handle through the synchronous job assignment.
            let handle = unsafe { std::os::windows::io::BorrowedHandle::borrow_raw(handle) };
            crate::runtime::own_process_tree(&handle)?
        };
        let stderr = child.stderr.take().context("missing npm stderr")?;
        let code = read_progress(stderr, progress).await?;
        let status = child.wait().await?;
        if status.success() {
            return Ok(());
        }
        // A cached manifest may predate the pinned release. Revalidate it once.
        if !refreshed && matches!(code, Some("ETARGET" | "ENOVERSIONS")) {
            refreshed = true;
            npm.args(["--prefer-offline=false", "--prefer-online"]);
            continue;
        }
        bail!(NpmFailure(code.unwrap_or("FAILED")));
    }
}

// Only pass aggregate npm timing events and error codes to clients. Logs can contain private URLs.
async fn read_progress(
    stderr: impl AsyncRead + Unpin,
    progress: &impl Fn(&str, u8, &str),
) -> Result<Option<&'static str>> {
    let mut lines = BufReader::new(stderr).lines();
    let mut code = None;
    let mut resolved = 0;
    let mut processed = 0;
    let mut downloaded = 0;
    let mut next_update = Instant::now();
    while let Some(line) = lines.next_line().await? {
        let (stage, message, count) = if line.starts_with("npm http fetch GET 200 ")
            && line.contains(".tgz")
            && !line.contains("(cache hit)")
        {
            downloaded += 1;
            ("npm-download", "downloading DSH dependencies", downloaded)
        } else if line.starts_with("npm timing idealTree:node_modules/") {
            resolved += 1;
            ("npm-resolve", RESOLVING, resolved)
        } else if line.starts_with("npm timing reifyNode:node_modules/") {
            processed += 1;
            ("npm", INSTALLING, processed)
        } else {
            if line.starts_with("npm timing idealTree Completed") {
                progress("npm", 0, INSTALLING);
            } else if let Some(value) = line
                .strip_prefix("npm error code ")
                .or_else(|| line.strip_prefix("npm ERR! code "))
                .map(str::trim)
                && let Some(value) = safe_code(value)
            {
                code = Some(value);
            }
            continue;
        };
        if count == 1 || Instant::now() >= next_update {
            let unit = if count == 1 { "package" } else { "packages" };
            progress(stage, 0, &format!("{message} · {count} {unit}"));
            next_update = Instant::now() + Duration::from_millis(250);
        }
    }
    Ok(code)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    #[tokio::test]
    async fn reports_only_package_counts_and_safe_errors() {
        let log = b"npm timing idealTree:#root Completed in 15ms\n\
            npm timing idealTree:node_modules/example Completed in 8ms\n\
            npm timing idealTree Completed in 100ms\n\
            npm http fetch GET 200 https://private.invalid/file.tgz?key=sensitive 11ms (cache miss)\n\
            npm timing reifyNode:node_modules/example Completed in 33ms\n\
            npm error code EAI_AGAIN\n\
            npm error code PRIVATE_SECRET\n\
            npm error code https://private.invalid\n";
        let events = RefCell::new(Vec::new());
        let code = read_progress(&log[..], &|stage, percent, message| {
            assert_eq!(percent, 0);
            events.borrow_mut().push(format!("{stage} {message}"));
        })
        .await
        .unwrap();
        assert_eq!(code, Some("EAI_AGAIN"));
        assert_eq!(
            events.into_inner(),
            [
                format!("npm-resolve {RESOLVING} · 1 package"),
                format!("npm {INSTALLING}"),
                "npm-download downloading DSH dependencies · 1 package".to_owned(),
                format!("npm {INSTALLING} · 1 package"),
            ]
        );
    }

    #[tokio::test]
    async fn refreshes_a_stale_manifest_only_once() {
        #[cfg(windows)]
        let mut npm = crate::install::background_command("cmd.exe");
        #[cfg(windows)]
        npm.args(["/d", "/c", "echo npm error code ETARGET 1>&2 & exit /b 1"]);
        #[cfg(unix)]
        let mut npm = crate::install::background_command("sh");
        #[cfg(unix)]
        npm.args(["-c", "echo 'npm error code ETARGET' >&2; exit 1"]);
        let mut npm = tokio::process::Command::from(npm);
        npm.stderr(Stdio::piped());
        let attempts = Cell::new(0);
        let err = run(&mut npm, &|_, _, _| attempts.set(attempts.get() + 1))
            .await
            .unwrap_err();
        assert_eq!(attempts.get(), 2);
        assert_eq!(err.to_string(), "npm install failed (ETARGET)");
    }

    #[test]
    fn interrupted_install_is_not_a_version_mismatch() {
        let home = tempfile::tempdir().unwrap();
        let runtime = managed_runtime_dir(home.path());
        let dir = runtime.join("npm");
        let entry = dir.join("node_modules/@deepseek-ai/dsh/lib/bin.js");
        fs::create_dir_all(entry.parent().unwrap()).unwrap();
        fs::write(entry, "").unwrap();
        fs::write(dir.join(INCOMPLETE), "").unwrap();
        assert!(super::super::detect_managed_binary(home.path(), &runtime).is_none());
    }
}

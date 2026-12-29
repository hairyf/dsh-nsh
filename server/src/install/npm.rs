use super::{DSH_VERSION, DshBinaryInfo, NPM_DSH_PACKAGE, managed_runtime_dir};
use anyhow::{Context, Result, bail};
use std::{fs, path::Path, process::Stdio, time::Duration};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::time::{Instant, timeout};

pub(super) const INCOMPLETE: &str = ".nsh-installing";
const INSTALLING: &str = "installing @deepseek-ai/dsh via npm";
const RESOLVING: &str = "resolving @deepseek-ai/dsh dependencies";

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
    progress: &impl Fn(&str, u8, &str),
) -> Result<DshBinaryInfo> {
    progress("npm", 0, INSTALLING);
    let dir = managed_runtime_dir(home).join("npm");
    let mut npm = tokio::process::Command::from(crate::tools::npm_command(home).await?);
    npm.current_dir(&dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .args([
            "install",
            "--prefix",
            ".",
            "--no-audit",
            "--no-fund",
            "--ignore-scripts",
            "--global=false",
            "--registry=https://registry.npmjs.org",
            "--save-exact",
            "--no-color",
            "--no-progress",
            "--loglevel=error",
            "--timing",
            "--prefer-offline",
        ])
        .arg(format!("{NPM_DSH_PACKAGE}@{DSH_VERSION}"));

    fs::create_dir_all(&dir)?;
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
        .context("npm install timed out")??;
    progress("npm-verify", 90, "verifying DSH version");
    let info = binary(home, &dir)
        .filter(|info| info.version.as_deref() == Some(DSH_VERSION))
        .with_context(|| format!("npm install failed: expected DSH {DSH_VERSION}"))?;
    fs::remove_file(marker)?;
    Ok(info)
}

async fn run(npm: &mut tokio::process::Command, progress: &impl Fn(&str, u8, &str)) -> Result<()> {
    let mut refreshed = false;
    loop {
        progress("npm-resolve", 0, RESOLVING);
        let mut child = npm.spawn().context("npm install failed to start")?;
        let stderr = child.stderr.take().context("missing npm stderr")?;
        let code = read_progress(stderr, progress).await?;
        let status = child.wait().await?;
        if status.success() {
            return Ok(());
        }
        // A cached manifest may predate the pinned release. Revalidate it once.
        if !refreshed && matches!(code.as_deref(), Some("ETARGET" | "ENOVERSIONS")) {
            refreshed = true;
            npm.args(["--prefer-offline=false", "--prefer-online"]);
            continue;
        }
        bail!(
            "npm install failed ({})",
            code.unwrap_or_else(|| status.to_string())
        );
    }
}

// Only pass aggregate npm timing events and error codes to clients. Logs can contain private URLs.
async fn read_progress(
    stderr: impl AsyncRead + Unpin,
    progress: &impl Fn(&str, u8, &str),
) -> Result<Option<String>> {
    let mut lines = BufReader::new(stderr).lines();
    let mut code = None;
    let mut resolved = 0;
    let mut processed = 0;
    let mut next_update = Instant::now();
    while let Some(line) = lines.next_line().await? {
        let (stage, message, count) = if line.starts_with("npm timing idealTree:node_modules/") {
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
                && (1..=32).contains(&value.len())
                && value
                    .bytes()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_')
            {
                code = Some(value.to_owned());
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
            npm timing reifyNode:node_modules/example Completed in 33ms\n\
            npm error code EAI_AGAIN\n\
            npm error code https://private.invalid\n";
        let events = RefCell::new(Vec::new());
        let code = read_progress(&log[..], &|stage, percent, message| {
            assert_eq!(percent, 0);
            events.borrow_mut().push(format!("{stage} {message}"));
        })
        .await
        .unwrap();
        assert_eq!(code.as_deref(), Some("EAI_AGAIN"));
        assert_eq!(
            events.into_inner(),
            [
                format!("npm-resolve {RESOLVING} · 1 package"),
                format!("npm {INSTALLING}"),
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

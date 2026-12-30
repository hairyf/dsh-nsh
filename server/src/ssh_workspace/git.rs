//! Read-only Git operations over the same OpenSSH profile as the file browser.
use super::*;
use std::process::Stdio;
use tokio::io::AsyncReadExt;

const LIMIT: usize = 1024 * 1024;

pub(super) async fn run(
    mut cmd: Command,
    channel: &sftp::Channel,
    op: &str,
    args: &Value,
) -> Result<Value> {
    let mut script = format!(
        r#"cd {} || exit 1
export GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0 GIT_LITERAL_PATHSPECS=1 GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL='' LC_ALL=C
safe_git() {{ git --no-pager -c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.untrackedCache=false "$@"; }}
command -v git >/dev/null || exit 1
safe_git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 42
safe_git config --name-only --get-regexp '^filter\..*\.(clean|smudge|process)$' >/dev/null && exit 43
"#,
        shell_quote(&channel.root)
    );
    if op == "git" {
        script.push_str(
            "safe_git rev-parse --show-prefix && safe_git status --porcelain=v1 --no-renames --branch --untracked-files=all -z -- .",
        );
    } else {
        let path = args["path"].as_str().context("invalid-path: diff")?;
        ensure!(!path.is_empty(), "invalid-path: diff");
        channel.resolve(path).await?;
        let path = shell_quote(path);
        let diff = "safe_git diff --relative --no-color --no-ext-diff --no-textconv --no-renames";
        script.push_str(&format!("if [ -n \"$(safe_git ls-files --others --exclude-standard -- {path})\" ]; then {diff} --no-index -- /dev/null {path} || test $? = 1; else {diff} --cached -- {path} && {diff} -- {path}; fi"));
    }
    let mut child = cmd
        .arg(script)
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()?;
    let mut out = Vec::new();
    let is_repo = timeout(Duration::from_secs(20), async {
        child
            .stdout
            .take()
            .unwrap()
            .take(LIMIT as u64 + 1)
            .read_to_end(&mut out)
            .await?;
        if out.len() <= LIMIT {
            let status = child.wait().await?;
            if status.code() == Some(42) && op == "git" {
                return Ok(false);
            }
            ensure!(status.success(), "git: command failed");
        }
        Ok::<bool, anyhow::Error>(true)
    })
    .await
    .context("git: timeout")??;
    let truncated = out.len() > LIMIT;
    out.truncate(LIMIT);
    let text = String::from_utf8_lossy(&out);
    if op == "diff" {
        return Ok(json!({"text":text,"truncated":truncated}));
    }
    let (prefix, status) = text.split_once('\n').unwrap_or(("", ""));
    let mut rows = status.split_terminator('\0');
    let branch = rows
        .next()
        .unwrap_or("")
        .trim_start_matches("## ")
        .split("...")
        .next()
        .unwrap_or("");
    let mut changes = vec![];
    for row in rows.take(1001) {
        if let (Some(status), Some(path)) = (
            row.get(..2),
            row.get(3..).and_then(|p| p.strip_prefix(prefix)),
        ) && path.split('/').all(sftp::valid)
        {
            changes.push(json!({"path":path,"status":status.trim()}));
        }
    }
    let truncated = truncated || changes.len() > 1000;
    changes.truncate(1000);
    Ok(json!({"isRepo":is_repo,"branch":branch,"changes":changes,"truncated":truncated}))
}

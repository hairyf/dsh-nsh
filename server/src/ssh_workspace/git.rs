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
probe=$(safe_git rev-parse --is-inside-work-tree 2>&1) || {{
  [ "$?" = 128 ] || exit 1
  case "$probe" in
    'fatal: not a git repository (or any of the parent directories): .git'|'fatal: not a git repository (or any parent up to mount point '*) ;;
    *) exit 1 ;;
  esac
  parent=$(pwd -P) || exit 1
  while :; do
    [ -x "$parent" ] && [ ! -e "$parent/.git" ] && [ ! -L "$parent/.git" ] || exit 1
    [ "$parent" = / ] && exit 42
    parent=$(dirname "$parent") || exit 1
  done
}}
[ "$probe" = true ] || exit 1
safe_git config --name-only --get-regexp '^filter\..*\.(clean|smudge|process)$' >/dev/null && exit 43
"#,
        shell_quote(&channel.root)
    );
    // A single change (e.g. a type change) can emit multiple diff headers.
    // Frame the two commands explicitly instead of guessing from the patch.
    let separator = uuid::Uuid::new_v4().to_string();
    if op == "git" {
        script.push_str(
            "safe_git rev-parse --show-prefix && safe_git status --porcelain=v1 --no-renames --branch --untracked-files=all -z -- .",
        );
    } else {
        let path = args["path"].as_str().context("invalid-path: diff")?;
        ensure!(!path.is_empty(), "invalid-path: diff");
        let (_, meta) = channel.resolve(path).await?;
        ensure!(
            meta.is_none_or(|m| m.is_regular()),
            "invalid-path: expected a file"
        );
        script.push_str(&diff_script(path, args["scope"].as_str(), &separator)?);
    }
    let limit = if op == "diff" {
        LIMIT + separator.len()
    } else {
        LIMIT
    };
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
            .take(limit as u64 + 1)
            .read_to_end(&mut out)
            .await?;
        if out.len() <= limit {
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
    if op == "diff" {
        return parse_diff(&out, &separator);
    }
    let truncated = out.len() > LIMIT;
    if truncated {
        // Never return a path cut in the middle of a porcelain record.
        out.truncate(
            out[..LIMIT]
                .iter()
                .rposition(|&b| b == 0)
                .map_or(0, |i| i + 1),
        );
    }
    Ok(parse_status(
        &String::from_utf8_lossy(&out),
        is_repo,
        truncated,
    ))
}

fn diff_script(path: &str, scope: Option<&str>, separator: &str) -> Result<String> {
    ensure!(
        matches!(scope, None | Some("all" | "staged" | "unstaged")),
        "git: invalid scope"
    );
    let path = shell_quote(&format!("./{path}"));
    let diff = "safe_git diff --relative --no-color --no-ext-diff --no-textconv --no-renames";
    let mut script = String::new();
    if scope != Some("unstaged") {
        script.push_str(&format!("{diff} --cached -- {path} || exit 1\n"));
    }
    script.push_str(&format!("printf '%s' '{separator}'\n"));
    if scope != Some("staged") {
        script.push_str(&format!(
            r#"untracked=$(safe_git ls-files --others --exclude-standard -- {path}) || exit 1
if [ -n "$untracked" ]; then
  {diff} --no-index -- /dev/null {path} || test $? = 1
else
  {diff} -- {path}
fi"#
        ));
    }
    Ok(script)
}

fn parse_diff(out: &[u8], separator: &str) -> Result<Value> {
    let split = out
        .windows(separator.len())
        .position(|w| w == separator.as_bytes());
    let (index, worktree) = match split {
        Some(i) => (&out[..i], &out[i + separator.len()..]),
        None if out.len() > LIMIT => (out, &[][..]),
        None => bail!("git: incomplete diff"),
    };
    let truncated = index.len() + worktree.len() > LIMIT;
    let staged = String::from_utf8_lossy(&index[..index.len().min(LIMIT)]);
    let remaining = LIMIT.saturating_sub(index.len());
    let unstaged = String::from_utf8_lossy(&worktree[..worktree.len().min(remaining)]);
    // JavaScript string offsets are UTF-16 code units, not byte positions.
    Ok(
        json!({"text":format!("{staged}{unstaged}"),"stagedLength":staged.encode_utf16().count(),"truncated":truncated}),
    )
}

fn parse_status(text: &str, is_repo: bool, truncated: bool) -> Value {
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
            changes.push(json!({"path":path,"status":status}));
        }
    }
    let truncated = truncated || changes.len() > 1000;
    changes.truncate(1000);
    json!({"isRepo":is_repo,"branch":branch,"changes":changes,"truncated":truncated,"scoped":true})
}

#[test]
fn porcelain_keeps_both_columns_and_subfolder_relative_paths() {
    let status = parse_status(
        "sub/\n## main...origin/main\0M  sub/index\0 M sub/tree\0AM sub/mixed\0D  sub/a b\0?? sub/a b\0 M outside\0",
        true,
        false,
    );
    assert_eq!(status["branch"], "main");
    assert_eq!(
        status["changes"],
        json!([
            {"path":"index","status":"M "},
            {"path":"tree","status":" M"},
            {"path":"mixed","status":"AM"},
            {"path":"a b","status":"D "},
            {"path":"a b","status":"??"}
        ])
    );
}

#[test]
fn framed_patches_preserve_unicode_offsets_and_truncation() -> Result<()> {
    let index = "diff --git a b\n+新🎒\ndiff --git a b\n";
    let output = format!("{index}separator-working\n");
    let diff = parse_diff(output.as_bytes(), "separator")?;
    assert_eq!(diff["stagedLength"], index.encode_utf16().count());
    assert_eq!(diff["text"], format!("{index}-working\n"));
    assert_eq!(diff["truncated"], false);
    assert!(parse_diff(b"missing", "separator").is_err());
    let partial = parse_diff(&vec![b'x'; LIMIT + 1], "separator")?;
    assert_eq!(partial["truncated"], true);
    assert_eq!(partial["stagedLength"], LIMIT);
    Ok(())
}

#[test]
fn index_and_worktree_commands_are_selected_independently() -> Result<()> {
    let index = diff_script("gone", Some("staged"), "separator")?;
    assert!(index.contains("--cached -- './gone'"));
    assert!(!index.contains("ls-files"));
    let working = diff_script("new", Some("unstaged"), "separator")?;
    assert!(!working.contains("--cached"));
    assert!(working.contains("--no-index -- /dev/null './new'"));
    let both = diff_script("gone", None, "separator")?;
    assert!(both.contains("--cached") && both.contains("--no-index"));
    assert!(diff_script("gone", Some("invalid"), "separator").is_err());
    Ok(())
}

//! Each SSH project uses its own tmux server, under the login user's socket
//! directory. Dropping the local SSH PTY detaches just that client.
use super::{project, shell_quote};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{process::Stdio, time::Duration};
use tokio::process::Command;

// The registered project key already binds the profile, host, endpoint
// (including user and port), and canonical root. Never take it from the client.
pub(super) fn socket(workspace: &str) -> Option<String> {
    project::project_key(workspace).map(|key| format!("nsh-{key}"))
}

fn valid(name: &str) -> bool {
    name.len() == 32 && name.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(super) fn open(socket: &str, root: &str, target: &str) -> Result<(String, String)> {
    let tmux = format!("exec env TERM=xterm-256color tmux -L {socket} -f /dev/null");
    if target == "new" {
        // UUIDv7 gives tabs a stable creation time without saving local metadata.
        let name = uuid::Uuid::now_v7().simple().to_string();
        let command = format!("cd {} && {tmux} new-session -s {name}", shell_quote(root));
        Ok((name, command))
    } else {
        ensure!(valid(target), "tmux/invalid-session");
        // '=' disables tmux's prefix/pattern matching. Never replace an expired
        // session with a fresh shell, or disconnect another attached client.
        Ok((
            target.to_owned(),
            format!("{tmux} attach-session -t '={target}'"),
        ))
    }
}

pub(super) fn list_command(socket: &str) -> String {
    // An unused socket has no server yet. tmux returns 1 for that empty list.
    format!(
        "command -v tmux >/dev/null 2>&1 || exit 127\n\
         tmux -L {socket} list-sessions -F 'nsh:#{{session_name}}' 2>/dev/null || test \"$?\" = 1 || exit 2\n\
         echo nsh-tmux-ok"
    )
}

fn sessions(output: &[u8]) -> Result<Vec<&str>> {
    let text = std::str::from_utf8(output).context("tmux/invalid-reply")?;
    ensure!(
        text.lines().last() == Some("nsh-tmux-ok"),
        "tmux/incomplete"
    );
    let mut names: Vec<_> = text
        .lines()
        .filter_map(|line| line.strip_prefix("nsh:"))
        .filter(|name| valid(name))
        .collect();
    names.sort_unstable_by(|a, b| b.cmp(a));
    names.dedup();
    Ok(names)
}

pub(super) async fn list(mut cmd: Command) -> Result<Value> {
    let output = tokio::time::timeout(
        Duration::from_secs(12),
        cmd.stdin(Stdio::null()).kill_on_drop(true).output(),
    )
    .await
    .context("tmux/timeout")??;
    ensure!(output.status.code() != Some(127), "tmux/unavailable");
    ensure!(output.status.success(), "tmux/failed");
    Ok(json!({ "sessions": sessions(&output.stdout)? }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconnect_only_attaches_to_the_exact_project_session() -> Result<()> {
        let project =
            |key: &str| format!("C:/profile/dsh-nsh/ssh-projects/{}", project::digest(key));
        let workspace = project("dev@box:22/project");
        let first = socket(&workspace).unwrap();
        let reopened = socket(&workspace.to_uppercase()).unwrap();
        assert_eq!(first, reopened);
        assert_ne!(Some(first.clone()), socket(&project("ops@box:22/project")));
        assert_ne!(Some(first.clone()), socket(&project("dev@box:22/other")));
        assert!(socket("C:/local").is_none());
        let (name, new) = open(&first, "/repo's dir", "new")?;
        assert!(new.starts_with("cd '/repo'\\''s dir' && "));
        assert!(new.ends_with(&format!("new-session -s {name}")));
        assert_ne!(open(&first, "/repo", "new")?.0, name);
        let (same, attach) = open(&reopened, "/unused", &name)?;
        assert_eq!(same, name);
        assert!(attach.ends_with(&format!("attach-session -t '={name}'")));
        assert!(!attach.contains("new-session") && !attach.contains("/unused"));
        for command in [&new, &attach, &list_command(&reopened)] {
            assert!(command.contains(&format!(" -L {first} ")));
        }
        for bad in ["", "*", "-d", &name[..12], "x; echo bad", &"x".repeat(32)] {
            assert!(open(&first, "/", bad).is_err());
        }
        Ok(())
    }

    #[test]
    fn listing_ignores_banners_and_foreign_sessions() -> Result<()> {
        let a = "a".repeat(32);
        let b = "b".repeat(32);
        let result =
            format!("banner\n{b}\nnsh:{a}\nnsh:foreign\nnsh:{b}\nnsh:{a}\nnsh-tmux-ok\r\n");
        assert_eq!(sessions(result.as_bytes())?, [b.as_str(), a.as_str()]);
        assert!(sessions(b"nsh-tmux-ok\n")?.is_empty());
        assert!(sessions(b"banner\n").is_err());
        Ok(())
    }
}

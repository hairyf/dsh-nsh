//! One OpenSSH subsystem per workspace, using the same config and askpass as the PTY.
use super::*;
use russh_sftp::{
    client::{SftpSession, error::Error},
    protocol::{FileAttributes, OpenFlags, StatusCode},
};
use std::process::Stdio;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const MAX_TEXT: u64 = 1024 * 1024;
const MAX_ENTRIES: usize = 1000;

pub(super) struct Channel {
    _child: tokio::process::Child,
    pub(super) session: Arc<SftpSession>,
    pub(super) root: String,
    pub(super) home: String,
    pub(super) writes: Mutex<()>,
}

fn login_error(message: &str) -> anyhow::Error {
    let msg = message.to_lowercase();
    if msg.contains("host key verification") || msg.contains("host identification has changed") {
        anyhow!("ssh/host-key-verification-failed")
    } else if msg.contains("permission denied") || msg.contains("authentication failed") {
        anyhow!("ssh/authentication-failed")
    } else if msg.contains("timed out") || msg.contains("timeout") {
        anyhow!("ssh/timeout")
    } else if msg.contains("subsystem request failed") {
        anyhow!("ssh/sftp-unavailable")
    } else {
        anyhow!("ssh/network-error")
    }
}

pub(super) fn failure(error: Error) -> anyhow::Error {
    match error {
        Error::Status(status) => match status.status_code {
            StatusCode::NoSuchFile => anyhow!("not-found: {}", status.error_message),
            StatusCode::PermissionDenied => anyhow!("permission-denied: {}", status.error_message),
            _ => anyhow!("ssh/sftp: {}", status.error_message),
        },
        Error::Timeout => anyhow!("ssh/timeout"),
        _ => anyhow!("ssh/disconnected: {error}"),
    }
}

pub(super) fn valid(name: &str) -> bool {
    !matches!(name, "" | "." | "..") && !name.contains('/') && !name.chars().any(char::is_control)
}

pub(super) fn join(parent: &str, name: &str) -> String {
    if parent.is_empty() {
        return name.to_owned();
    }
    format!("{}/{name}", parent.trim_end_matches('/'))
}

pub(super) async fn inspect(session: &SftpSession, path: &str) -> Result<Option<FileAttributes>> {
    match session.symlink_metadata(path).await {
        Ok(meta) => Ok(Some(meta)),
        Err(Error::Status(s)) if s.status_code == StatusCode::NoSuchFile => Ok(None),
        Err(e) => Err(failure(e)),
    }
}

impl Channel {
    pub(super) async fn start(mut cmd: Command, path: &str) -> Result<Self> {
        ensure!(
            path.len() <= 4096
                && !path.chars().any(char::is_control)
                && !path.split('/').any(|s| s == ".."),
            "invalid-path: folder"
        );
        let mut child = cmd
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .context("ssh/start-failed")?;
        let stream = tokio::io::join(child.stdout.take().unwrap(), child.stdin.take().unwrap());
        let mut stderr = child.stderr.take().unwrap();
        let errors = tokio::spawn(async move {
            let mut msg = Vec::new();
            let _ = (&mut stderr).take(16384).read_to_end(&mut msg).await;
            let _ = tokio::io::copy(&mut stderr, &mut tokio::io::sink()).await;
            login_error(&String::from_utf8_lossy(&msg))
        });
        let session = match timeout(Duration::from_secs(20), SftpSession::new(stream))
            .await
            .context("ssh/timeout")?
        {
            Ok(s) => s,
            Err(_) => {
                return Err(timeout(Duration::from_millis(500), errors)
                    .await
                    .ok()
                    .and_then(Result::ok)
                    .unwrap_or_else(|| anyhow!("ssh/network-error")));
            }
        };
        session.set_timeout(15);
        let home = session.canonicalize(".").await.map_err(failure)?;
        let requested = match path {
            "~" => home.clone(),
            p if p.starts_with("~/") => join(&home, &p[2..]),
            p if p.starts_with('/') => p.to_owned(),
            _ => bail!("invalid-path: folder"),
        };
        let root = session.canonicalize(requested).await.map_err(failure)?;
        ensure!(
            root.starts_with('/')
                && !root.chars().any(char::is_control)
                && session
                    .metadata(root.as_str())
                    .await
                    .map_err(failure)?
                    .is_dir(),
            "invalid-path: folder"
        );
        Ok(Self {
            _child: child,
            session: Arc::new(session),
            home,
            root,
            writes: Mutex::new(()),
        })
    }

    // Check the canonical parent as well as the leaf. Never follow a workspace symlink.
    pub(super) async fn resolve(&self, relative: &str) -> Result<(String, Option<FileAttributes>)> {
        ensure!(
            relative.is_empty() || (relative.len() <= 4096 && relative.split('/').all(valid)),
            "invalid-path: outside workspace"
        );
        let path = if relative.is_empty() {
            self.root.clone()
        } else {
            join(&self.root, relative)
        };
        let parent = path
            .rsplit_once('/')
            .map(|(p, _)| if p.is_empty() { "/" } else { p })
            .unwrap_or("/");
        let actual = self.session.canonicalize(parent).await.map_err(failure)?;
        ensure!(actual == parent, "invalid-path: symlink");
        let meta = inspect(&self.session, &path).await?;
        ensure!(
            meta.as_ref().is_none_or(|m| m.is_regular() || m.is_dir()),
            "invalid-path: unsupported entry"
        );
        Ok((path, meta))
    }

    async fn read(&self, path: &str, meta: &FileAttributes) -> Result<String> {
        ensure!(meta.is_regular(), "invalid-path: expected a file");
        ensure!(
            meta.size.unwrap_or_default() <= MAX_TEXT,
            "too-large: file exceeds 1 MiB"
        );
        let mut bytes = Vec::new();
        self.session
            .open(path)
            .await
            .map_err(failure)?
            .take(MAX_TEXT + 1)
            .read_to_end(&mut bytes)
            .await?;
        ensure!(
            bytes.len() as u64 <= MAX_TEXT,
            "too-large: file exceeds 1 MiB"
        );
        ensure!(!bytes.contains(&0), "binary: NUL");
        String::from_utf8(bytes).context("binary: invalid UTF-8")
    }

    async fn check_version(
        &self,
        relative: &str,
        version: &Value,
    ) -> Result<(String, Option<FileAttributes>)> {
        let (path, meta) = self.resolve(relative).await?;
        if version.is_null() {
            ensure!(meta.is_none(), "already-exists: destination exists");
        } else {
            let current = self
                .read(&path, meta.as_ref().context("conflict: file removed")?)
                .await?;
            ensure!(
                project::digest(&current) == *version,
                "conflict: file changed"
            );
        }
        Ok((path, meta))
    }

    async fn write(&self, relative: &str, args: &Value) -> Result<Value> {
        let text = args["text"]
            .as_str()
            .context("invalid-path: expected text")?;
        ensure!(
            text.len() as u64 <= MAX_TEXT,
            "too-large: file exceeds 1 MiB"
        );
        ensure!(!text.contains('\0'), "binary: NUL");
        let (path, meta) = self.check_version(relative, &args["version"]).await?;
        let tmp = format!(
            "{}/.nsh-{}",
            path.rsplit_once('/').unwrap().0,
            uuid::Uuid::new_v4()
        );
        let flags = OpenFlags::WRITE | OpenFlags::CREATE | OpenFlags::EXCLUDE;
        let attrs = FileAttributes {
            permissions: Some(
                meta.and_then(|m| m.permissions)
                    .map_or(0o600, |p| p & 0o777),
            ),
            ..Default::default()
        };
        let mut out = self
            .session
            .open_with_flags_and_attributes(tmp.as_str(), flags, attrs)
            .await
            .map_err(failure)?;
        let result: Result<()> = async {
            out.write_all(text.as_bytes()).await?;
            out.shutdown().await?;
            self.check_version(relative, &args["version"]).await?;
            if args["version"].is_null() {
                self.session
                    .rename(tmp.as_str(), path.as_str())
                    .await
                    .map_err(failure)?;
            } else {
                ensure!(
                    self.session
                        .posix_rename(tmp.as_str(), path.as_str())
                        .await
                        .map_err(failure)?,
                    "ssh/sftp: atomic rename unsupported"
                );
            }
            Ok(())
        }
        .await;
        if let Err(e) = result {
            let _ = self.session.remove_file(tmp).await;
            return Err(e);
        }
        Ok(json!({"version":project::digest(text)}))
    }

    pub(super) async fn call(&self, op: &str, args: &Value) -> Result<Value> {
        if matches!(op, "findFiles" | "search") {
            return self.search(op, args).await;
        }
        let relative = args["path"].as_str().context("invalid-path: path")?;
        ensure!(op == "list" || !relative.is_empty(), "invalid-path: root");
        let _guard = if matches!(op, "write" | "mkdir" | "rename" | "delete") {
            Some(self.writes.lock().await)
        } else {
            None
        };
        if op == "write" {
            return self.write(relative, args).await;
        }
        let (path, meta) = self.resolve(relative).await?;
        if op == "mkdir" {
            ensure!(meta.is_none(), "already-exists: destination exists");
            self.session.create_dir(path).await.map_err(failure)?;
            return Ok(json!({}));
        }
        let meta = meta.context("not-found: missing entry")?;
        match op {
            "list" => {
                ensure!(meta.is_dir(), "invalid-path: expected directory");
                let mut entries = vec![];
                for item in self.session.read_dir(path).await.map_err(failure)? {
                    let raw = item.file_name();
                    let name = raw.as_str();
                    if !valid(name) {
                        continue;
                    }
                    let meta = item.metadata();
                    let kind = if meta.is_dir() {
                        "dir"
                    } else if meta.is_regular() {
                        "file"
                    } else if meta.is_symlink() {
                        "link"
                    } else {
                        "other"
                    };
                    entries.push(json!({"name":name,"path":join(relative,name),"kind":kind,"size":meta.size.unwrap_or_default()}));
                }
                entries.sort_by_cached_key(|v| {
                    (
                        v["kind"] != "dir",
                        v["name"].as_str().unwrap().to_lowercase(),
                    )
                });
                let truncated = entries.len() > MAX_ENTRIES;
                entries.truncate(MAX_ENTRIES);
                return Ok(json!({"entries":entries,"truncated":truncated}));
            }
            "read" => {
                let text = self.read(&path, &meta).await?;
                return Ok(json!({"text":text,"version":project::digest(&text)}));
            }
            "rename" => {
                let to = args["to"].as_str().context("invalid-path: target")?;
                let (dest, exists) = self.resolve(to).await?;
                ensure!(exists.is_none(), "already-exists: destination exists");
                self.session.rename(path, dest).await.map_err(failure)?;
            }
            "delete" if meta.is_dir() => {
                ensure!(
                    self.session
                        .read_dir(path.as_str())
                        .await
                        .map_err(failure)?
                        .next()
                        .is_none(),
                    "not-empty: folder contains files"
                );
                self.session.remove_dir(path).await.map_err(failure)?;
            }
            "delete" => {
                self.check_version(relative, &args["version"]).await?;
                self.session.remove_file(path).await.map_err(failure)?;
            }
            _ => bail!("ssh/unknown-operation"),
        }
        Ok(json!({}))
    }

    async fn search(&self, op: &str, args: &Value) -> Result<Value> {
        let query = args["query"]
            .as_str()
            .context("ssh/query")?
            .trim()
            .to_lowercase();
        ensure!(
            query.len() <= 512 && (op == "findFiles" || !query.is_empty()),
            "ssh/query"
        );
        let mut folders = std::collections::VecDeque::from([String::new()]);
        let mut results = vec![];
        let mut scanned = 0;
        let mut truncated = false;
        let start = Instant::now();
        'walk: while let Some(relative) = folders.pop_front() {
            let (path, _) = self.resolve(&relative).await?;
            let Ok(entries) = self.session.read_dir(path).await else {
                continue;
            };
            for item in entries {
                scanned += 1;
                if scanned > 20000
                    || results.len() >= 200
                    || start.elapsed() > Duration::from_secs(12)
                {
                    truncated = true;
                    break 'walk;
                }
                let raw = item.file_name();
                let name = raw.as_str();
                if !valid(name)
                    || matches!(name, ".git" | "node_modules" | "target" | "dist" | ".cache")
                {
                    continue;
                }
                let child = join(&relative, name);
                if item.metadata().is_dir() {
                    folders.push_back(child);
                    continue;
                }
                if !item.metadata().is_regular() {
                    continue;
                }
                if op == "findFiles" {
                    if child.to_lowercase().contains(&query) {
                        results.push(json!(child));
                    }
                    continue;
                }
                let Ok((path, Some(meta))) = self.resolve(&child).await else {
                    continue;
                };
                let Ok(text) = self.read(&path, &meta).await else {
                    continue;
                };
                for (i, line) in text.lines().enumerate() {
                    if line.to_lowercase().contains(&query) {
                        results.push(json!({"path":child,"line":i+1,"text":line.chars().take(500).collect::<String>()}));
                        if results.len() >= 200 {
                            truncated = true;
                            break 'walk;
                        }
                    }
                }
            }
        }
        Ok(if op == "findFiles" {
            json!({"paths":results})
        } else {
            json!({"matches":results,"truncated":truncated})
        })
    }
}

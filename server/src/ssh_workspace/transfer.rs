//! Bidirectional transfers stage complete trees beside their destination.
use super::{
    sftp::{Channel, failure, inspect, join, valid},
    *,
};
use russh_sftp::protocol::OpenFlags;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::{
    fs,
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
};

#[derive(Default)]
pub(super) struct Manager(StdMutex<Option<Arc<Job>>>);
struct Job {
    status: StdMutex<Value>,
    cancelled: AtomicBool,
}
impl Drop for Manager {
    fn drop(&mut self) {
        if let Some(job) = self.0.get_mut().unwrap() {
            job.cancelled.store(true, Ordering::Release);
        }
    }
}
impl Manager {
    pub(super) fn call(&self, channel: Arc<Channel>, op: &str, args: &Value) -> Result<Value> {
        let mut active = self.0.lock().unwrap();
        if op == "transferStart" {
            ensure!(
                active
                    .as_ref()
                    .is_none_or(|job| job.status.lock().unwrap()["state"] != "running"),
                "transfer/busy"
            );
            let id = uuid::Uuid::new_v4().to_string();
            let initial = json!({"id":id,"state":"running","done":0,"total":0});
            let job = Arc::new(Job {
                status: StdMutex::new(initial.clone()),
                cancelled: AtomicBool::new(false),
            });
            *active = Some(job.clone());
            let args = args.clone();
            tokio::spawn(async move {
                let result = job.run(&channel, &args).await;
                let mut status = job.status.lock().unwrap();
                match result {
                    Ok(()) if status["state"] == "running" => status["state"] = json!("done"),
                    Ok(()) => (),
                    Err(_) if job.cancelled.load(Ordering::Acquire) => {
                        status["state"] = json!("cancelled")
                    }
                    Err(error) => {
                        status["error"] = json!(error.to_string());
                        status["state"] = json!("failed");
                    }
                }
            });
            return Ok(initial);
        }
        ensure!(
            matches!(op, "transferStatus" | "transferCancel"),
            "transfer/invalid"
        );
        let job = active.as_ref().context("transfer/expired")?;
        let status = job.status.lock().unwrap();
        ensure!(status["id"] == args["id"], "transfer/expired");
        if op == "transferCancel" {
            job.cancelled.store(true, Ordering::Release);
        }
        Ok(status.clone())
    }
}

#[derive(Clone, Copy)]
enum Side<'a> {
    Local,
    Remote(&'a Channel),
}
#[derive(Debug, Eq, PartialEq)]
struct Entry {
    name: String,
    folder: bool,
    bytes: u64,
    modified: u128,
}

fn safe(name: &str) -> bool {
    valid(name)
        && !name.contains(['\\', ':'])
        && !name.ends_with([' ', '.'])
        && Path::new(name).components().count() == 1
}

impl Side<'_> {
    async fn stat(self, path: &str, name: String) -> Result<Option<Entry>> {
        match self {
            Self::Remote(channel) => {
                let Some(m) = inspect(&channel.session, path).await? else {
                    return Ok(None);
                };
                ensure!(
                    m.is_dir() || m.is_regular(),
                    "invalid-path: links cannot be transferred"
                );
                Ok(Some(Entry {
                    name,
                    folder: m.is_dir(),
                    bytes: m.size.unwrap_or_default(),
                    modified: m.mtime.unwrap_or_default() as u128,
                }))
            }
            Self::Local => {
                let m = match fs::symlink_metadata(path).await {
                    Ok(m) => m,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                    Err(e) => return Err(e.into()),
                };
                ensure!(
                    m.is_dir() || m.is_file(),
                    "invalid-path: links cannot be transferred"
                );
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    ensure!(
                        m.file_attributes() & 0x400 == 0,
                        "invalid-path: reparse point"
                    );
                }
                let modified = m
                    .modified()?
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos();
                Ok(Some(Entry {
                    name,
                    folder: m.is_dir(),
                    bytes: m.len(),
                    modified,
                }))
            }
        }
    }
    async fn children(self, path: &str) -> Result<Vec<String>> {
        let mut children = vec![];
        match self {
            Self::Local => {
                let mut dir = fs::read_dir(path).await?;
                while let Some(e) = dir.next_entry().await? {
                    children.push(
                        e.file_name()
                            .into_string()
                            .map_err(|_| anyhow!("invalid-path: Unicode"))?,
                    );
                }
            }
            Self::Remote(c) => {
                for e in c.session.read_dir(path).await.map_err(failure)? {
                    children.push(e.file_name());
                }
            }
        }
        children.sort();
        Ok(children)
    }
    async fn mkdir(self, path: &str) -> Result<()> {
        match self {
            Self::Local => fs::create_dir(path).await?,
            Self::Remote(c) => c.session.create_dir(path).await.map_err(failure)?,
        }
        Ok(())
    }
    async fn rename(self, from: &str, to: &str) -> Result<()> {
        ensure!(
            self.stat(to, String::new()).await?.is_none(),
            "conflict: destination changed"
        );
        match self {
            Self::Local => fs::rename(from, to).await?,
            Self::Remote(c) => c.session.rename(from, to).await.map_err(failure)?,
        }
        Ok(())
    }
    async fn remove_tree(self, root: &str, tree: &[Entry]) -> Result<()> {
        for item in tree.iter().rev() {
            let path = descendant(root, &item.name);
            match self {
                Self::Local if item.folder => fs::remove_dir(path).await?,
                Self::Local => fs::remove_file(path).await?,
                Self::Remote(c) if item.folder => {
                    c.session.remove_dir(path).await.map_err(failure)?
                }
                Self::Remote(c) => c.session.remove_file(path).await.map_err(failure)?,
            }
        }
        Ok(())
    }
    async fn read(self, path: &str) -> Result<Box<dyn AsyncRead + Unpin + Send>> {
        match self {
            Self::Local => Ok(Box::new(fs::File::open(path).await?)),
            Self::Remote(c) => Ok(Box::new(c.session.open(path).await.map_err(failure)?)),
        }
    }
    async fn create(self, path: &str) -> Result<Box<dyn AsyncWrite + Unpin + Send>> {
        match self {
            Self::Local => Ok(Box::new(fs::File::create_new(path).await?)),
            Self::Remote(c) => Ok(Box::new(
                c.session
                    .open_with_flags(
                        path,
                        OpenFlags::WRITE | OpenFlags::CREATE | OpenFlags::EXCLUDE,
                    )
                    .await
                    .map_err(failure)?,
            )),
        }
    }
}
fn descendant(path: &str, name: &str) -> String {
    if name.is_empty() {
        path.to_owned()
    } else {
        join(path, name)
    }
}
impl Job {
    fn check(&self) -> Result<()> {
        ensure!(
            !self.cancelled.load(Ordering::Acquire),
            "transfer/cancelled"
        );
        Ok(())
    }
    async fn tree(&self, side: Side<'_>, path: &str) -> Result<Vec<Entry>> {
        let mut pending = vec![String::new()];
        let mut tree = vec![];
        while let Some(name) = pending.pop() {
            self.check()?;
            let child = descendant(path, &name);
            let item = side.stat(&child, name.clone()).await?;
            if name.is_empty() && item.is_none() {
                return Ok(tree);
            }
            let item = item.context("conflict: missing entry")?;
            if item.folder {
                for part in side.children(&child).await? {
                    ensure!(safe(&part), "invalid-path: unsupported filename");
                    pending.push(join(&name, &part));
                    ensure!(
                        tree.len() + pending.len() <= 100000,
                        "transfer/too-many-files"
                    );
                }
            }
            tree.push(item);
        }
        Ok(tree)
    }
    async fn run(&self, c: &Channel, args: &Value) -> Result<()> {
        self.check()?;
        let local = args["localPath"].as_str().context("invalid-path: local")?;
        ensure!(
            Path::new(local).is_absolute(),
            "invalid-path: absolute local path required"
        );
        let relative = args["remotePath"]
            .as_str()
            .context("invalid-path: remote")?;
        let (remote, meta) = c.resolve(relative).await?;
        let meta = meta.context("not-found: remote path")?;
        let (source, src, target, folder, name) = match args["direction"].as_str() {
            Some("upload") => {
                ensure!(meta.is_dir(), "invalid-path: remote directory");
                let name = Path::new(local)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .context("invalid-path: filename")?;
                (Side::Local, local, Side::Remote(c), remote.as_str(), name)
            }
            Some("download") => {
                ensure!(
                    Side::Local
                        .stat(local, String::new())
                        .await?
                        .is_some_and(|e| e.folder),
                    "invalid-path: local directory"
                );
                let name = remote
                    .rsplit('/')
                    .next()
                    .context("invalid-path: filename")?;
                (Side::Remote(c), remote.as_str(), Side::Local, local, name)
            }
            _ => bail!("transfer/invalid"),
        };
        ensure!(safe(name), "invalid-path: filename");
        let dest = join(folder, name);
        let before = self.tree(target, &dest).await?;
        self.status.lock().unwrap()["destination"] = json!(dest);
        if !before.is_empty() {
            let version = project::digest(&format!("{src:?}:{dest:?}:{before:?}"));
            if args["version"] != version {
                let mut status = self.status.lock().unwrap();
                status["state"] = json!("conflict");
                status["version"] = json!(version);
                return Ok(());
            }
        }
        let tree = self.tree(source, src).await?;
        ensure!(!tree.is_empty(), "not-found: source");
        let total = tree
            .iter()
            .filter(|e| !e.folder)
            .try_fold(0u64, |sum, e| sum.checked_add(e.bytes))
            .context("transfer/too-large")?;
        self.status.lock().unwrap()["total"] = json!(total);
        let stage = join(folder, &format!(".nsh-{}", uuid::Uuid::new_v4()));
        let mut count = 0;
        let result: Result<()> = async {
            let mut done = 0u64;
            let mut buf = vec![0; 64 * 1024];
            for item in &tree {
                self.check()?;
                let from = descendant(src, &item.name);
                let to = descendant(&stage, &item.name);
                if item.folder {
                    target.mkdir(&to).await?;
                    count += 1;
                    continue;
                }
                ensure!(
                    source.stat(&from, item.name.clone()).await?.as_ref() == Some(item),
                    "conflict: source changed"
                );
                let mut input = source.read(&from).await?;
                let mut output = target.create(&to).await?;
                count += 1;
                let mut left = item.bytes;
                loop {
                    self.check()?;
                    let n = input.read(&mut buf).await?;
                    if n == 0 {
                        break;
                    }
                    left = left
                        .checked_sub(n as u64)
                        .context("conflict: source grew")?;
                    output.write_all(&buf[..n]).await?;
                    done += n as u64;
                    self.status.lock().unwrap()["done"] = json!(done);
                }
                output.shutdown().await?;
                ensure!(left == 0, "conflict: source changed");
            }
            ensure!(
                self.tree(source, src).await? == tree,
                "conflict: source changed"
            );
            let _guard = c.writes.lock().await;
            ensure!(
                self.tree(target, &dest).await? == before,
                "conflict: destination changed"
            );
            self.check()?;
            if before.is_empty() {
                return target.rename(&stage, &dest).await;
            }
            let backup = join(folder, &format!(".nsh-backup-{}", uuid::Uuid::new_v4()));
            target.rename(&dest, &backup).await?;
            if let Err(error) = target.rename(&stage, &dest).await {
                target
                    .rename(&backup, &dest)
                    .await
                    .with_context(|| format!("transfer/restore: {backup}"))?;
                return Err(error);
            }
            count = 0;
            target
                .remove_tree(&backup, &before)
                .await
                .with_context(|| format!("transfer/backup: {backup}"))
        }
        .await;
        if result.is_err() && count > 0 {
            let _ = target.remove_tree(&stage, &tree[..count]).await;
        }
        result
    }
}

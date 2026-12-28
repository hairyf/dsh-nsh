//! The host records preimages at message boundaries. Only the service can
//! apply them, through a directory handle rooted at the live session's cwd.
use anyhow::{Result, ensure};
use cap_std::fs::{Dir, File, Metadata, MetadataExt, OpenOptions};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};

const MAX_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Deserialize)]
struct Index {
    cwd: PathBuf,
    checkpoints: Vec<Checkpoint>,
}

#[derive(Deserialize)]
struct Checkpoint {
    id: String,
    files: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    path: String,
    #[serde(flatten)]
    state: State,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum State {
    File { digest: String, mode: u32 },
    Absent,
    Skipped { reason: String },
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn linked(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(unix)]
    {
        meta.is_symlink()
    }
}

#[cfg(windows)]
fn single_link(file: &File) -> bool {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
    };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: file owns the live handle, and info is writable for this call.
    let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) };
    ok != 0 && info.nNumberOfLinks == 1
}

#[cfg(unix)]
fn single_link(file: &File) -> bool {
    file.metadata().is_ok_and(|meta| meta.nlink() == 1)
}

fn metadata(dir: &Dir, name: &str) -> Result<Option<Metadata>> {
    match dir.symlink_metadata(name) {
        Ok(meta) => {
            ensure!(!linked(&meta), "unsafe");
            Ok(Some(meta))
        }
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn read(dir: &Dir, name: &str) -> Result<Option<Vec<u8>>> {
    let Some(meta) = metadata(dir, name)? else {
        return Ok(None);
    };
    ensure!(meta.is_file(), "unsafe");
    ensure!(meta.len() <= MAX_BYTES, "oversized");
    let file = dir.open(name)?;
    let meta = file.metadata()?;
    ensure!(
        meta.is_file() && !linked(&meta) && single_link(&file),
        "unsafe"
    );
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 <= MAX_BYTES, "oversized");
    Ok(Some(bytes))
}

fn valid_component(name: &str) -> bool {
    !name.is_empty() && !name.ends_with(['.', ' ']) && !name.contains([':', '\\', '\0'])
}

// Walk through directory capabilities, including when re-creating a missing
// parent. Refuse symlinks and junctions even if they point inside the workspace.
fn parent<'a>(root: &Dir, name: &'a str, create: bool) -> Result<Option<(Dir, &'a str)>> {
    ensure!(name.split('/').all(valid_component), "unsafe");
    let mut parts = name.split('/');
    let leaf = parts.next_back().unwrap();
    let mut dir = root.try_clone()?;
    for part in parts {
        match metadata(&dir, part)? {
            Some(meta) => ensure!(meta.is_dir(), "parent-changed"),
            None if create => dir.create_dir(part)?,
            None => return Ok(None),
        }
        dir = dir.open_dir(part)?;
    }
    Ok(Some((dir, leaf)))
}

fn blob(store: &Dir, digest: &str) -> Result<Vec<u8>> {
    ensure!(
        digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit()),
        "missing"
    );
    let bytes = read(store, digest)?.ok_or_else(|| anyhow::anyhow!("missing"))?;
    ensure!(hash(&bytes) == digest, "missing");
    Ok(bytes)
}

#[derive(Serialize)]
struct Change {
    path: String,
    state: State,
    observed: Option<String>,
}

struct Plan {
    root: Dir,
    store: Dir,
    changes: Vec<Change>,
    skipped: Vec<Value>,
}

impl Plan {
    fn preview(&self) -> Result<Value> {
        let changes: Vec<_> = self
            .changes
            .iter()
            .map(|entry| {
                let action = if matches!(entry.state, State::Absent) {
                    "delete"
                } else {
                    "restore"
                };
                json!({"path":entry.path,"action":action})
            })
            .collect();
        Ok(
            json!({"available":true,"changes":changes,"skipped":self.skipped,
            "fingerprint":hash(&serde_json::to_vec(&self.changes)?)}),
        )
    }

    fn inspect(&self, path: String, state: State) -> Result<Option<Change>> {
        let observed = match parent(&self.root, &path, false)? {
            Some((dir, name)) => read(&dir, name)?.map(|data| hash(&data)),
            None => None,
        };
        match &state {
            State::File { digest, .. } => {
                if observed.as_ref() == Some(digest) {
                    return Ok(None);
                }
                blob(&self.store, digest)?;
            }
            State::Absent if observed.is_none() => return Ok(None),
            State::Absent => (),
            State::Skipped { reason } => anyhow::bail!("{reason}"),
        }
        Ok(Some(Change {
            path,
            state,
            observed,
        }))
    }

    fn apply(&self, change: &Change) -> Result<()> {
        let (dir, name) = parent(&self.root, &change.path, true)?.unwrap();
        let unchanged = || -> Result<()> {
            ensure!(
                read(&dir, name)?.map(|bytes| hash(&bytes)) == change.observed,
                "file changed"
            );
            Ok(())
        };
        let State::File { digest, mode } = &change.state else {
            ensure!(matches!(change.state, State::Absent), "unsafe");
            unchanged()?;
            dir.remove_file(name)?;
            return Ok(());
        };
        let bytes = blob(&self.store, digest)?;
        let tmp = format!(".nsh-{}", uuid::Uuid::new_v4());
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use cap_std::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = dir.open_with(&tmp, &options)?;
        let result = (|| -> Result<()> {
            file.write_all(&bytes)?;
            #[cfg(unix)]
            {
                use cap_std::fs::{Permissions, PermissionsExt};
                file.set_permissions(Permissions::from_mode(mode & 0o777))?;
            }
            #[cfg(windows)]
            if mode & 0o200 == 0 {
                let mut perms = file.metadata()?.permissions();
                perms.set_readonly(true);
                file.set_permissions(perms)?;
            }
            file.sync_all()?;
            drop(file);
            unchanged()?;
            dir.rename(&tmp, &dir, name)?;
            Ok(())
        })();
        if result.is_err() {
            let _ = dir.remove_file(&tmp);
        }
        result
    }
}

fn plan(home: &Path, session_id: &str, message_id: &str, cwd: &Path) -> Result<Option<Plan>> {
    let mut store = Dir::open_ambient_dir(home, cap_std::ambient_authority())?;
    for part in ["nsh-rewind-v1", &hash(session_id.as_bytes())] {
        if metadata(&store, part)?.is_none() {
            return Ok(None);
        }
        store = store.open_dir(part)?;
    }
    let Some(index) = read(&store, "index.json")? else {
        return Ok(None);
    };
    let index: Index = serde_json::from_slice(&index)?;
    ensure!(
        cwd.is_absolute() && index.cwd.is_absolute(),
        "invalid workspace"
    );
    let canonical = cwd.canonicalize()?;
    #[cfg(windows)]
    let canonical = Path::new(
        canonical
            .to_str()
            .unwrap_or_default()
            .trim_start_matches(r"\\?\"),
    );
    ensure!(canonical == index.cwd, "workspace changed");
    let mut points = index
        .checkpoints
        .into_iter()
        .skip_while(|point| point.id != message_id)
        .peekable();
    if points.peek().is_none() {
        return Ok(None);
    }
    // A path first touched after this prompt has no row at the boundary.
    // Its earliest subsequent preimage is the state to bring back.
    let mut files = BTreeMap::new();
    for point in points {
        for entry in point.files {
            files.entry(entry.path).or_insert(entry.state);
        }
    }
    let mut plan = Plan {
        root: Dir::open_ambient_dir(canonical, cap_std::ambient_authority())?,
        store,
        changes: Vec::new(),
        skipped: Vec::new(),
    };
    for (path, state) in files {
        match plan.inspect(path.clone(), state) {
            Ok(Some(change)) => plan.changes.push(change),
            Ok(None) => (),
            Err(err) => {
                let reason = match err.to_string().as_str() {
                    "missing" => "missing",
                    "oversized" => "oversized",
                    "parent-changed" => "parent-changed",
                    _ => "unsafe",
                };
                plan.skipped.push(json!({"path":path,"reason":reason}));
            }
        }
    }
    Ok(Some(plan))
}

pub(super) fn preview(
    home: &Path,
    session_id: &str,
    message_id: &str,
    cwd: &Path,
) -> Result<Value> {
    match plan(home, session_id, message_id, cwd)? {
        Some(plan) => plan.preview(),
        None => Ok(json!({"available":false,"reason":"no-checkpoint"})),
    }
}

pub(super) fn restore(
    home: &Path,
    session_id: &str,
    message_id: &str,
    cwd: &Path,
    preview: &Value,
) -> Result<Value> {
    let Some(plan) = plan(home, session_id, message_id, cwd)? else {
        return Ok(json!({"applied":false,"reason":"no-checkpoint"}));
    };
    ensure!(plan.preview()? == *preview, "rewind/files-changed");
    let mut restored = Vec::new();
    let mut deleted = Vec::new();
    let mut failed = Vec::new();
    for change in &plan.changes {
        match plan.apply(change) {
            Err(error) => failed.push(json!({"path":change.path,"message":error.to_string()})),
            Ok(()) if matches!(change.state, State::Absent) => deleted.push(&change.path),
            Ok(()) => restored.push(&change.path),
        }
    }
    Ok(
        json!({"applied":true,"restored":restored,"deleted":deleted,"failed":failed,"skipped":plan.skipped}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn fixture() -> Result<(tempfile::TempDir, PathBuf, PathBuf)> {
        let home = tempfile::tempdir()?;
        let cwd = home.path().join("workspace");
        fs::create_dir(&cwd)?;
        let store = home.path().join("nsh-rewind-v1").join(hash(b"session"));
        fs::create_dir_all(&store)?;
        let digest = hash(b"old");
        fs::write(store.join(&digest), "old")?;
        fs::write(cwd.join("a"), "new")?;
        fs::write(cwd.join("b"), "added")?;
        fs::write(
            store.join("index.json"),
            serde_json::to_vec(&json!({
                "cwd":cwd.canonicalize()?.to_string_lossy().trim_start_matches(r"\\?\"),
                "checkpoints":[
                    {"id":"first","files":[{"path":"a","kind":"file","digest":digest,"mode":420}]},
                    {"id":"second","files":[{"path":"a","kind":"absent"},{"path":"b","kind":"absent"}]}
                ]
            }))?,
        )?;
        Ok((home, cwd, store))
    }

    #[test]
    fn restores_first_versions_and_removes_created_files_after_restart() -> Result<()> {
        let (home, cwd, _) = fixture()?;
        let load = || preview(home.path(), "session", "first", &cwd);
        let before = load()?;
        assert_eq!(
            before["changes"],
            json!([{"path":"a","action":"restore"},{"path":"b","action":"delete"}])
        );
        let result = restore(home.path(), "session", "first", &cwd, &before)?;
        assert_eq!(result["failed"], json!([]));
        assert_eq!(fs::read(cwd.join("a"))?, b"old");
        assert!(!cwd.join("b").exists());
        assert_eq!(load()?["changes"], json!([]));
        Ok(())
    }

    #[test]
    fn rejects_stale_confirmation_and_skips_links_and_damaged_backups() -> Result<()> {
        let (home, cwd, store) = fixture()?;
        let load = || preview(home.path(), "session", "first", &cwd);
        let before = load()?;
        fs::write(cwd.join("a"), "external edit")?;
        assert!(restore(home.path(), "session", "first", &cwd, &before).is_err());
        assert_eq!(fs::read(cwd.join("a"))?, b"external edit");
        fs::hard_link(cwd.join("b"), home.path().join("link"))?;
        fs::write(store.join(hash(b"old")), "bad")?;
        let skipped = load()?;
        assert_eq!(skipped["changes"], json!([]));
        assert_eq!(
            skipped["skipped"],
            json!([{"path":"a","reason":"missing"},{"path":"b","reason":"unsafe"}])
        );
        assert!(preview(home.path(), "session", "first", home.path()).is_err());
        assert_eq!(
            preview(home.path(), "other", "first", &cwd)?["available"],
            false
        );
        Ok(())
    }
}

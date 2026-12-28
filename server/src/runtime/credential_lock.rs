use super::RuntimeSupervisor;
use std::fs::{self, OpenOptions};
use std::io;
use std::path::Path;
use std::time::Duration;

const NAME: &str = ".credentials.yaml.lock";
const STALE: Duration = Duration::from_secs(120);
pub(super) const BUSY: &str = "DSH credential store is busy (.credentials.yaml.lock).";
const INCOMPLETE: &str = "DSH credential lock is incomplete (.credentials.yaml.lock).";
const UNAVAILABLE: &str = "Cannot access or move the DSH credential lock (.credentials.yaml.lock).";

fn empty_lock(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => Ok(meta.len() == 0),
        Ok(_) => Err(io::ErrorKind::InvalidData.into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

impl RuntimeSupervisor {
    pub(super) async fn prepare_credential_lock(&self) -> Result<(), &'static str> {
        let path = self.dsh_home.join(NAME);
        if !empty_lock(&path).map_err(|_| UNAVAILABLE)? {
            return Ok(());
        }
        // DSH creates the file before writing its PID. Give a concurrent writer
        // time to publish the record, then serialize repairs across profiles.
        tokio::time::sleep(Duration::from_millis(250)).await;
        let _guard = self
            .open_lock("credential-recovery.lock")
            .map_err(|_| UNAVAILABLE)?
            .ok_or(BUSY)?;
        if !empty_lock(&path).map_err(|_| UNAVAILABLE)? {
            return Ok(());
        }
        recover_empty_lock(&path)
    }
}

fn recover_empty_lock(path: &Path) -> Result<(), &'static str> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE,
        };
        options
            .share_mode(FILE_SHARE_DELETE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path).map_err(|_| UNAVAILABLE)?;
    let meta = file.metadata().map_err(|_| UNAVAILABLE)?;
    if !meta.is_file() || meta.len() != 0 {
        return Err(BUSY);
    }
    if meta
        .modified()
        .map_err(|_| UNAVAILABLE)?
        .elapsed()
        .unwrap_or_default()
        < STALE
    {
        return Err(INCOMPLETE);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let current = fs::symlink_metadata(path).map_err(|_| UNAVAILABLE)?;
        if current.dev() != meta.dev() || current.ino() != meta.ino() || current.len() != 0 {
            return Err(BUSY);
        }
    }
    // DSH itself reclaims exited PIDs, but cannot reclaim an empty record.
    fs::rename(
        path,
        path.with_file_name(format!("{NAME}.orphan-{}", uuid::Uuid::new_v4())),
    )
    .map_err(|_| UNAVAILABLE)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;
    use tempfile::tempdir;

    #[tokio::test]
    async fn retry_quarantines_only_an_old_empty_lock() -> io::Result<()> {
        let dir = tempdir()?;
        let runtime = RuntimeSupervisor::new(dir.path().into(), "nsh".into(), 0);
        let path = dir.path().join(NAME);
        let credentials = dir.path().join(".credentials.yaml");
        fs::write(&credentials, "unchanged")?;
        fs::write(&path, "")?;
        assert_eq!(runtime.prepare_credential_lock().await, Err(INCOMPLETE));
        assert!(path.exists());
        fs::File::options()
            .write(true)
            .open(&path)?
            .set_modified(SystemTime::now() - STALE)?;
        assert_eq!(runtime.prepare_credential_lock().await, Ok(()));
        assert!(!path.exists());
        assert!(dir.path().read_dir()?.flatten().any(|f| {
            f.file_name()
                .to_string_lossy()
                .starts_with(".credentials.yaml.lock.orphan-")
        }));
        assert_eq!(fs::read_to_string(credentials)?, "unchanged");
        for record in [format!("{}\n", std::process::id()), "partial".to_owned()] {
            fs::write(&path, &record)?;
            fs::File::options()
                .write(true)
                .open(&path)?
                .set_modified(SystemTime::now() - STALE)?;
            assert_eq!(runtime.prepare_credential_lock().await, Ok(()));
            assert_eq!(fs::read_to_string(&path)?, record);
        }
        Ok(())
    }

    #[test]
    fn stderr_reports_only_a_fixed_hint_for_credential_contention() {
        let (tx, rx) = std::sync::mpsc::channel();
        let input = b"plugin warning\nFileLockError: atomic-write: timed out waiting for the writer lock at /private/.credentials.yaml.lock\n";
        super::super::read_launch_hint(&input[..], tx);
        assert_eq!(rx.recv().unwrap(), BUSY);
    }
}

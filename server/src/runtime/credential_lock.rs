use super::RuntimeSupervisor;
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

const NAME: &str = ".credentials.yaml.lock";
const MAX_RECORD: u64 = 11; // Positive int32 PID plus LF.
const STALE: Duration = Duration::from_secs(120);
pub(super) const BUSY: &str = "DSH credential store is busy (.credentials.yaml.lock).";
const INCOMPLETE: &str = "DSH credential lock is incomplete (.credentials.yaml.lock).";
const UNAVAILABLE: &str = "Cannot access or move the DSH credential lock (.credentials.yaml.lock).";

// Match dsh-atomic-write: a PID record is complete only with its final newline.
// A failed process query (e.g. access denied) is not evidence of exit.
fn exited(record: &[u8]) -> bool {
    let Some(digits) = record.strip_suffix(b"\n") else {
        return false;
    };
    if !digits.iter().all(u8::is_ascii_digit) {
        return false;
    }
    let Some(pid) = std::str::from_utf8(digits)
        .ok()
        .and_then(|s| s.parse::<i32>().ok())
    else {
        return false;
    };
    if pid <= 0 || pid as u32 == std::process::id() {
        return false;
    }
    #[cfg(unix)]
    {
        // Signal zero probes process existence without delivering a signal.
        unsafe {
            libc::kill(pid, 0) == -1
                && io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
        }
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::{
            Foundation::{CloseHandle, ERROR_INVALID_PARAMETER, GetLastError},
            System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        };
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid as u32);
            if handle.is_null() {
                return GetLastError() == ERROR_INVALID_PARAMETER;
            }
            CloseHandle(handle);
        }
        false
    }
}

// DSH reclaims a dead writer itself, but an interrupted takeover can leave a
// second exclusive-create file blocking every retry for this exact PID record.
fn recovery_target(path: &Path) -> io::Result<Option<PathBuf>> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => meta,
        Ok(_) => return Err(io::ErrorKind::InvalidData.into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    if meta.len() == 0 {
        return Ok(Some(path.to_owned()));
    }
    if meta.len() > MAX_RECORD {
        return Ok(None);
    }
    let mut record = Vec::new();
    match lock_options().open(path) {
        Ok(file) => file.take(MAX_RECORD + 1).read_to_end(&mut record)?,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let hash = format!("{:x}", Sha256::digest(&record));
    let claim = path.with_file_name(format!("{NAME}.takeover-{}", &hash[..16]));
    if !claim.try_exists()? || !exited(&record) {
        return Ok(None);
    }
    Ok(Some(claim))
}

impl RuntimeSupervisor {
    pub(super) async fn prepare_credential_lock(&self) -> Result<(), &'static str> {
        let path = self.dsh_home.join(NAME);
        let Some(target) = recovery_target(&path).map_err(|_| UNAVAILABLE)? else {
            return Ok(());
        };
        // DSH creates the file before writing its PID. Give a concurrent writer
        // time to publish the record, then serialize repairs across profiles.
        tokio::time::sleep(Duration::from_millis(250)).await;
        let _guard = self
            .open_lock("credential-recovery.lock")
            .map_err(|_| UNAVAILABLE)?
            .ok_or(BUSY)?;
        if recovery_target(&path).map_err(|_| UNAVAILABLE)?.as_ref() != Some(&target) {
            return Ok(());
        }
        recover_lock(&target, &path)
    }
}

fn lock_options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    options
}

fn recover_lock(path: &Path, primary: &Path) -> Result<(), &'static str> {
    let options = lock_options();
    #[cfg(windows)]
    let options = {
        use std::os::windows::fs::OpenOptionsExt;
        let mut options = options;
        options.share_mode(windows_sys::Win32::Storage::FileSystem::FILE_SHARE_DELETE);
        options
    };
    let file = match options.open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(UNAVAILABLE),
    };
    let meta = file.metadata().map_err(|_| UNAVAILABLE)?;
    if !meta.is_file() || meta.len() > MAX_RECORD {
        return Err(BUSY);
    }
    if meta.len() != 0 {
        if path == primary {
            return Ok(());
        }
        let mut record = Vec::new();
        (&file)
            .take(MAX_RECORD + 1)
            .read_to_end(&mut record)
            .map_err(|_| UNAVAILABLE)?;
        if !exited(&record) {
            return Ok(());
        }
    }
    if meta
        .modified()
        .map_err(|_| UNAVAILABLE)?
        .elapsed()
        .unwrap_or_default()
        < STALE
    {
        return Err(if meta.len() == 0 { INCOMPLETE } else { BUSY });
    }
    if path != primary
        && recovery_target(primary)
            .map_err(|_| UNAVAILABLE)?
            .as_deref()
            != Some(path)
    {
        return Ok(());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let current = fs::symlink_metadata(path).map_err(|_| UNAVAILABLE)?;
        if current.dev() != meta.dev() || current.ino() != meta.ino() || current.len() != meta.len()
        {
            return Err(BUSY);
        }
    }
    let mut backup = path.as_os_str().to_owned();
    backup.push(format!(".orphan-{}", uuid::Uuid::new_v4()));
    fs::rename(path, backup).map_err(|_| UNAVAILABLE)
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
        let input = b"nsh-api-entry: startup failed\nplugin warning\nFileLockError: atomic-write: timed out waiting for the writer lock at /private/.credentials.yaml.lock\n";
        super::super::read_launch_hint(&input[..], tx);
        assert_eq!(super::super::launch_hint(&rx, Duration::ZERO), Some(BUSY));
    }

    #[tokio::test]
    async fn only_the_stale_claim_for_an_exited_writer_is_quarantined() -> io::Result<()> {
        let dir = tempdir()?;
        let runtime = RuntimeSupervisor::new(dir.path().into(), "nsh".into(), 0);
        let path = dir.path().join(NAME);
        let claim = dir.path().join(format!("{NAME}.takeover-4225294e0b1c4799"));
        let unrelated = dir.path().join(format!("{NAME}.takeover-ffffffffffffffff"));
        let writer = "2147483647\n";
        fs::write(&path, writer)?;
        fs::write(&unrelated, "")?;
        fs::write(&claim, "")?;
        assert_eq!(runtime.prepare_credential_lock().await, Err(INCOMPLETE));
        let live = format!("{}\n", std::process::id());
        for record in [
            live.as_str(),
            "partial",
            "0\n",
            "2147483647",
            "",
            "2147483646\n",
        ] {
            fs::write(&claim, record)?;
            fs::File::options()
                .write(true)
                .open(&claim)?
                .set_modified(SystemTime::now() - STALE)?;
            assert_eq!(runtime.prepare_credential_lock().await, Ok(()));
            if matches!(record, "" | "2147483646\n") {
                assert!(!claim.exists());
            } else {
                assert_eq!(fs::read_to_string(&claim)?, record);
            }
            assert_eq!(fs::read_to_string(&path)?, writer);
            assert!(unrelated.exists());
        }
        Ok(())
    }

    #[tokio::test]
    async fn writer_change_during_the_grace_period_cancels_recovery() -> io::Result<()> {
        let dir = tempdir()?;
        let runtime = RuntimeSupervisor::new(dir.path().into(), "nsh".into(), 0);
        let path = dir.path().join(NAME);
        let claim = dir.path().join(format!("{NAME}.takeover-4225294e0b1c4799"));
        fs::write(&path, "2147483647\n")?;
        fs::write(&claim, "")?;
        fs::File::options()
            .write(true)
            .open(&claim)?
            .set_modified(SystemTime::now() - STALE)?;
        let (result, changed) = tokio::join!(runtime.prepare_credential_lock(), async {
            fs::write(&path, format!("{}\n", std::process::id()))
        });
        changed?;
        assert_eq!(result, Ok(()));
        assert!(claim.exists());
        Ok(())
    }
}

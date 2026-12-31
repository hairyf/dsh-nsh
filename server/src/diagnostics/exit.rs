//! Keep the marker locked for the entire lifetime of each desktop client.
//! Multiple App/TUI processes share DSH_HOME. A marker only represents an
//! unexpected shutdown when its lock was released without removing the file.
use super::*;
use std::sync::OnceLock;

static ACTIVE: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
static REGISTERED: OnceLock<bool> = OnceLock::new();
const MARKER: &str = "running";

pub(super) struct Marker {
    path: PathBuf,
    _lease: File,
}

// The native backend cache lives until process exit and is never dropped.
// Close all remaining sessions on a normal CRT shutdown as well as on Drop.
extern "C" fn shutdown() {
    if let Ok(paths) = ACTIVE.try_lock() {
        for path in paths.iter() {
            let _ = fs::remove_file(path);
        }
    }
}

impl Marker {
    pub(super) fn start(dir: &Path) -> Result<Self> {
        unsafe extern "C" {
            fn atexit(callback: extern "C" fn()) -> i32;
        }
        // SAFETY: the process-wide callback has C ABI, requires no arguments,
        // and only reads a static registry. Each process registers it once.
        ensure!(
            *REGISTERED.get_or_init(|| unsafe { atexit(shutdown) == 0 }),
            "logging/no-exit-hook"
        );
        let path = dir.join(MARKER);
        let lease = File::create_new(&path)?;
        fs2::FileExt::try_lock_exclusive(&lease)?;
        ACTIVE.lock().unwrap().push(path.clone());
        Ok(Self {
            path,
            _lease: lease,
        })
    }
}

impl Drop for Marker {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        ACTIVE.lock().unwrap().retain(|path| path != &self.path);
    }
}

pub(super) fn unexpected(dir: &Path) -> Option<Value> {
    let marker = File::options().write(true).open(dir.join(MARKER)).ok()?;
    fs2::FileExt::try_lock_exclusive(&marker).ok()?;
    let at = dir
        .file_name()?
        .to_str()?
        .split_once('-')?
        .0
        .parse::<u64>()
        .ok()?;
    Some(json!({"at":at,"stage":"client","reason":"unclean_shutdown","dir":dir}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_and_cleanly_closed_clients_are_not_crashes() -> Result<()> {
        let root = tempfile::tempdir()?;
        let first = Logs::start(root.path());
        let second = Logs::start(root.path());
        assert_eq!(second.info(None)?["crashes"], json!([]));
        let dir = first.dir.clone();
        drop(first);
        assert_eq!(second.info(None)?["crashes"], json!([]));
        File::create_new(dir.join(MARKER))?;
        assert_eq!(second.info(None)?["crashes"][0]["stage"], "client");
        Ok(())
    }
}

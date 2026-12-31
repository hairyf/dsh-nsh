use super::*;
use crate::types::now_ms;
use serde_json::{Value, json};

impl StateStore {
    pub(super) fn state_write_lock(&self) -> Result<fs::File> {
        fs::create_dir_all(&self.root)?;
        lock_for_write(&self.root.join("state.lock"))
    }

    pub(super) fn known_good_path(&self) -> PathBuf {
        self.backups_dir().join("last-good.json")
    }

    pub(super) fn read_state(&self) -> Result<PersistedState> {
        let path = self.state_path();
        let bytes = match fs::read(&path) {
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                return Ok(default_seeded_state());
            }
            result => result.with_context(|| format!("failed to read {}", path.display()))?,
        };
        if let Ok(state) = serde_json::from_slice(&bytes) {
            return Ok(state);
        }
        // A different client may have repaired the same file while we waited.
        let _guard = self.state_write_lock()?;
        let raw = fs::read(&path)?;
        let error = match serde_json::from_slice(&raw) {
            Ok(state) => return Ok(state),
            Err(error) => error,
        };
        // A valid JSON file from another client version is not a crash.
        if error.is_data() && serde_json::from_slice::<Value>(&raw).is_ok() {
            return Err(error).context("incompatible state file");
        }
        let backup = self.known_good_path();
        let (state, source) = match fs::read(&backup) {
            Ok(bytes) => (
                serde_json::from_slice::<PersistedState>(&bytes)
                    .context("could not verify the state backup")?,
                Some(backup),
            ),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                (default_seeded_state(), None)
            }
            Err(err) => return Err(err).context("could not load the state backup"),
        };
        let at = now_ms();
        let saved = self
            .backups_dir()
            .join(format!("damaged-{at}-{}.json", uuid::Uuid::new_v4()));
        write_atomic(&saved, &raw, true)?;
        write_atomic(&path, &serde_json::to_vec_pretty(&state)?, true)?;
        // The parser's error message can contain private configuration values.
        let record = json!({"at":at,"source":source,"preserved":saved,"line":error.line(),"column":error.column()});
        let _ = write_atomic(
            &self.backups_dir().join("recovery.json"),
            &serde_json::to_vec(&record)?,
            true,
        );
        Ok(state)
    }

    pub(crate) fn recovery(&self) -> Option<Value> {
        let bytes = fs::read(self.backups_dir().join("recovery.json")).ok()?;
        serde_json::from_slice(&bytes).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn damaged_state_is_preserved_and_restored_only_once() -> Result<()> {
        let root = tempfile::tempdir()?;
        let store = StateStore::new(root.path());
        let mut state = store.load()?;
        state.settings.lang = "zh-CN".to_owned();
        state.channels[0].api_key = Some("secret-key-for-test".into());
        store.save(&state)?;
        assert!(!fs::read_to_string(store.known_good_path())?.contains("secret-key-for-test"));
        fs::write(store.state_path(), b"{broken")?;
        assert_eq!(store.load()?.settings.lang, "zh-CN");
        let recovery = store.recovery().unwrap();
        assert_eq!(
            fs::read(recovery["preserved"].as_str().unwrap())?,
            b"{broken"
        );
        assert_eq!(store.load()?.channels[0].api_key, state.channels[0].api_key);
        assert_eq!(store.recovery().unwrap(), recovery);
        fs::write(store.state_path(), b"{}")?;
        assert!(store.load().is_err());
        assert_eq!(fs::read(store.state_path())?, b"{}");
        fs::write(store.known_good_path(), b"invalid")?;
        fs::write(store.state_path(), b"{second")?;
        assert!(store.load().is_err());
        assert_eq!(fs::read(store.state_path())?, b"{second");
        Ok(())
    }
}

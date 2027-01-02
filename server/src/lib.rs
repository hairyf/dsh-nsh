pub mod agents;
pub mod channels;
pub mod connection;
mod diagnostics;
mod environment;
pub mod http;
mod inject;
pub mod install;
mod toolchain;
mod managed_pnpm;
mod offline;
mod plugin_guard;
mod tools;
pub mod migrate;
pub mod pty;
pub mod remote;
pub mod runtime;
pub mod service;
pub mod ssh_workspace;
pub mod store;
pub mod transcript;
pub mod types;
pub mod workspace;

pub const DEFAULT_PROFILE: &str = "nsh";
pub const DEFAULT_PORT: u16 = 4820;
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(target_os = "ios")]
pub fn default_home() -> String {
    // The embedded host changes HOME for Node. Resolve the app sandbox once,
    // before startup, so subsequent bridge instances reuse the same backend.
    static HOME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    HOME.get_or_init(|| {
        dirs::home_dir()
            .map(|base| {
                ios_home(&base.canonicalize().unwrap_or(base))
                    .to_string_lossy()
                    .into_owned()
            })
            .unwrap_or_else(|| ".dsh".to_owned())
    })
    .clone()
}

#[cfg(not(target_os = "ios"))]
pub fn default_home() -> String {
    if let Ok(home) = std::env::var("DSH_HOME")
        && !home.trim().is_empty()
    {
        return home;
    }
    #[cfg(target_os = "android")]
    {
        let pkg = std::fs::read("/proc/self/cmdline")
            .ok()
            .and_then(|bytes| {
                bytes
                    .split(|&b| b == 0)
                    .find_map(|part| {
                        let s = std::str::from_utf8(part).ok()?.trim();
                        if s.is_empty() { None } else { Some(s.to_owned()) }
                    })
            })
            .unwrap_or_else(|| "com.longbridge.nsh.host".to_owned());
        return format!("/data/user/0/{pkg}/files/.dsh");
    }
    #[cfg(not(target_os = "android"))]
    dirs::home_dir()
        .map(|p| home_under(&p).to_string_lossy().into_owned())
        .unwrap_or_else(|| ".dsh".to_owned())
}

// NodeMobile validates the real <guest>/root/.dsh path. Keep older remote-only
// installs usable if the same-volume move fails, without merging two homes.
#[cfg(any(test, target_os = "ios"))]
fn ios_home(base: &std::path::Path) -> std::path::PathBuf {
    use std::fs;
    use std::io::ErrorKind;

    let old = base.join(".dsh");
    let root = base.join("Library/Application Support/dsh-nsh/runtime/rootfs/root");
    let home = root.join(".dsh");
    match fs::symlink_metadata(&home) {
        Ok(meta) if meta.is_dir() => return home,
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        _ => return old,
    }
    match fs::symlink_metadata(&old) {
        Err(error) if error.kind() == ErrorKind::NotFound => home,
        Ok(meta) if meta.is_dir() => {
            if fs::create_dir_all(&root).is_ok() && fs::rename(&old, &home).is_ok() {
                home
            } else {
                old
            }
        }
        _ => old,
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn home_under(base: &std::path::Path) -> std::path::PathBuf {
    // DSH profiles share a workspace registry. Keep existing NSH installations
    // on their original home, but never switch an independent install back.
    let used_by_nsh = |root: &std::path::Path| {
        root.join("dsh-nsh/state.json").is_file()
            || root
                .join("profiles")
                .join(DEFAULT_PROFILE)
                .join("package.json")
                .is_file()
    };
    let independent = base.join(".dsh-nsh");
    let shared = base.join(".dsh");
    if !used_by_nsh(&independent) && used_by_nsh(&shared) {
        shared
    } else {
        independent
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_contract() {
        assert_eq!(DEFAULT_PROFILE, "nsh");
        assert_eq!(DEFAULT_PORT, 4820);
        assert!(!VERSION.is_empty());
    }

    #[test]
    fn ios_home_migrates_once_without_merging_or_overwriting() -> std::io::Result<()> {
        use std::fs;
        let base = tempfile::tempdir()?;
        let old = base.path().join(".dsh");
        let home = ios_home(base.path());
        assert!(home.ends_with("runtime/rootfs/root/.dsh"));
        let state = "dsh-nsh/state.json";
        fs::create_dir_all(old.join("dsh-nsh"))?;
        fs::write(old.join(state), "saved pairing")?;
        let blocked = base.path().join("Library");
        fs::write(&blocked, "blocked")?;
        assert_eq!(ios_home(base.path()), old);
        fs::remove_file(blocked)?;
        assert_eq!(ios_home(base.path()), home);
        assert!(!old.exists());
        fs::create_dir_all(old.join("dsh-nsh"))?;
        fs::write(old.join(state), "other pairing")?;
        assert_eq!(ios_home(base.path()), home);
        assert_eq!(fs::read_to_string(home.join(state))?, "saved pairing");
        assert_eq!(fs::read_to_string(old.join(state))?, "other pairing");
        Ok(())
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    #[test]
    fn desktop_home_distinguishes_dsh_data_from_an_nsh_installation() -> std::io::Result<()> {
        for marker in ["dsh-nsh/state.json", "profiles/nsh/package.json"] {
            let user = tempfile::tempdir()?;
            let base = user.path();
            let shared = base.join(".dsh");
            let independent = base.join(".dsh-nsh");
            assert_eq!(home_under(base), independent);
            std::fs::create_dir_all(shared.join("sessions"))?;
            assert_eq!(home_under(base), independent);
            assert!(!independent.exists());
            for home in [&shared, &independent] {
                let path = home.join(marker);
                std::fs::create_dir_all(path.parent().unwrap())?;
                std::fs::write(path, "{}")?;
                assert_eq!(home_under(base), *home);
            }
        }
        Ok(())
    }
}

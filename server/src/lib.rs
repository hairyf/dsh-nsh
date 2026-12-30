pub mod agents;
pub mod channels;
pub mod connection;
pub mod http;
mod inject;
pub mod install;
mod environment;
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
        .map(|p| p.join(".dsh").to_string_lossy().into_owned())
        .unwrap_or_else(|| ".dsh".to_owned())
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
}

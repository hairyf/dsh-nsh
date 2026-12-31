//! DSH Go's in-process NodeMobile runtime, pinned by the iOS build.
pub(super) mod archive;
#[cfg(target_os = "ios")]
mod host;

use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "ios")]
pub(super) use host::{available, running, set_foreground, start, stop, wait_stopped};

pub(super) const DSH_VERSION: &str = "0.3.0-rc.2";

// The framework enforces <guest>/root/.dsh and <guest>/root/workspace. Keep
// its code and Linux data outside that guest, including across app upgrades.
pub(super) fn runtime_dir(home: &Path) -> PathBuf {
    home.ancestors().nth(3).unwrap_or(home).join("ios/tree")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct State {
    phase: String,
    base_url: String,
    token: String,
}

impl State {
    fn credentials(self) -> Result<(String, String)> {
        // Match the host's strict NSH entry parser. Never log its state or URL.
        let port = self
            .base_url
            .strip_prefix("http://127.0.0.1:")
            .and_then(|value| value.parse::<u16>().ok());
        ensure!(
            self.phase == "running"
                && port.is_some_and(|port| port != 0)
                && !self.token.is_empty()
                && self
                    .token
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')),
            "Invalid iOS runtime endpoint"
        );
        Ok((self.base_url, self.token))
    }
}

// host_core.cpp consumes these in order after its sandbox patch. Keep patches
// in their original directories so Cordis resolves relative imports correctly.
fn launch_environment(cmd: &Command, profile: &str) -> Result<Vec<(String, String)>> {
    let mut env = vec![("NSH_IOS_PROFILE".to_owned(), profile.to_owned())];
    for (key, value) in cmd.get_envs() {
        let key = key.to_str().context("Invalid iOS environment key")?;
        ensure!(!key.starts_with("NSH_IOS_"), "Reserved iOS engine input");
        let value = value
            .and_then(|value| value.to_str())
            .context("Invalid iOS environment value")?;
        env.push((key.to_owned(), value.to_owned()));
    }
    let mut args = cmd.get_args();
    let mut index = 0;
    while let Some(flag) = args.next() {
        ensure!(flag == "--patch", "Unsupported iOS engine argument");
        let patch = args
            .next()
            .and_then(|arg| arg.to_str())
            .context("Missing iOS overlay")?;
        ensure!(
            Path::new(patch).is_absolute(),
            "Expected an absolute iOS overlay path"
        );
        env.push((format!("NSH_IOS_PATCH_{index}"), patch.to_owned()));
        index += 1;
    }
    ensure!(index != 0, "Missing iOS API overlay");
    Ok(env)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_running_loopback_credentials_are_accepted() {
        let check = |phase: &str, endpoint: &str, token: &str| {
            State {
                phase: phase.to_owned(),
                base_url: endpoint.to_owned(),
                token: token.to_owned(),
            }
            .credentials()
        };
        let url = "http://127.0.0.1:8080";
        assert!(check("running", url, "test-token_1").is_ok());
        assert!(check("starting", url, "stale").is_err());
        assert!(check("running", url, "").is_err());
        assert!(check("running", "http://127.0.0.1:1@example.com", "test").is_err());
        assert!(check("running", "http://127.0.0.1:0", "test").is_err());
    }

    #[test]
    fn ios_overlay_order_preserves_api_only_last() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let home = dir.path().join("rootfs/root/.dsh");
        assert_eq!(runtime_dir(&home), dir.path().join("ios/tree"));
        for (profile, safe) in [("nsh", false), ("nsh-safe", true)] {
            crate::runtime::ensure_nsh_profile_dir(&home, profile, safe)?;
            let mut cmd = Command::new("dsh");
            crate::runtime::configure_ios(&mut cmd, &home, profile, safe)?;
            let env = launch_environment(&cmd, profile)?;
            assert_eq!(env[0], ("NSH_IOS_PROFILE".into(), profile.into()));
            let patches: Vec<_> = env
                .iter()
                .filter(|(key, _)| key.starts_with("NSH_IOS_PATCH_"))
                .collect();
            assert_eq!(patches.len() == 1, safe);
            for (index, (key, path)) in patches.iter().enumerate() {
                assert_eq!(key, &format!("NSH_IOS_PATCH_{index}"));
                assert!(Path::new(path).is_file());
            }
            assert!(
                Path::new(&patches.last().unwrap().1).ends_with(".nsh/api-only/cordis.patch.yml")
            );
            cmd.arg("--patch");
            assert!(launch_environment(&cmd, profile).is_err());
        }
        Ok(())
    }
}

//! Only OpenSSH may compare and update its known_hosts files. Run its prompt
//! separately, with no login credentials, shell or agent forwarding.
use super::{Auth, RemoteHost, ssh_base};
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD_NO_PAD};
use std::{fs, path::Path, time::Duration};
use tokio::time::timeout;

pub(super) const UNAVAILABLE: &str = "ssh/host-key-unavailable";

fn valid(value: &str) -> bool {
    value.strip_prefix("SHA256:").is_some_and(|hash| {
        hash.len() == 43
            && STANDARD_NO_PAD
                .decode(hash)
                .is_ok_and(|raw| raw.len() == 32)
    })
}

pub(super) async fn verify(
    host: &RemoteHost,
    config: Option<&Path>,
    node: &Path,
    expected: Option<&str>,
) -> Result<String> {
    ensure!(expected.is_none_or(valid), "ssh/invalid-fingerprint");
    ensure!(node.is_file(), "{UNAVAILABLE}");
    let dir = tempfile::tempdir().context(UNAVAILABLE)?;
    let script = dir.path().join("verify.cjs");
    fs::write(&script, include_bytes!("../runtime/host-key.cjs")).context(UNAVAILABLE)?;
    let path = script.to_string_lossy().replace('\\', "/");
    ensure!(!path.contains(['"', '\n', '\r']), "{UNAVAILABLE}");
    let mut cmd = ssh_base(host, config, Auth::VerifyHost)?;
    cmd.env("SSH_ASKPASS", node)
        .env("SSH_ASKPASS_REQUIRE", "force")
        .env("DISPLAY", "nsh:0")
        .env("LC_ALL", "C")
        .env("NODE_OPTIONS", format!("--require=\"{path}\""))
        .env("NSH_TRUST_FINGERPRINT", expected.unwrap_or_default())
        .arg("--")
        .arg(&host.address)
        .kill_on_drop(true);
    // SSH exits unsuccessfully even on a matching fingerprint because this
    // process deliberately offers no authentication. The login is still strict.
    let output = timeout(Duration::from_secs(14), cmd.output())
        .await
        .context("ssh/timeout: checking host key")?
        .context(UNAVAILABLE)?;
    let diagnostics = String::from_utf8_lossy(&output.stderr);
    if diagnostics.contains("REMOTE HOST IDENTIFICATION HAS CHANGED") {
        bail!("ssh/host-key-changed");
    }
    let prompt = fs::read_to_string(dir.path().join("prompt")).context(UNAVAILABLE)?;
    let (kind, fingerprint) = prompt.split_once(' ').context(UNAVAILABLE)?;
    ensure!(
        valid(fingerprint)
            && !kind.is_empty()
            && kind.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'),
        "{UNAVAILABLE}"
    );
    if let Some(expected) = expected {
        ensure!(fingerprint == expected, "ssh/host-key-changed");
        ensure!(
            !diagnostics.contains("Host key verification failed")
                && !diagnostics.contains("Failed to add the host"),
            "{UNAVAILABLE}"
        );
    }
    Ok(prompt)
}

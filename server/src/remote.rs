use crate::types::{RemoteHost, TranscriptState, now_ms};
use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::process::Command;

pub(crate) mod gateway;
pub(crate) mod gateway_client;
pub(crate) mod noise_ik;
pub(crate) mod redact;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareReplayPackage {
    pub format: String,
    pub id: String,
    pub title: String,
    pub created_at: u64,
    pub ttl_days: u32,
    pub checksum_sha256: String,
    pub transcript: TranscriptState,
}

pub fn probe_ssh_host(host: &RemoteHost) -> Result<(bool, Option<String>, String)> {
    let target = match host.username.as_deref() {
        Some(u) if !u.trim().is_empty() => format!("{u}@{}", host.address),
        _ => host.address.clone(),
    };
    let output = Command::new("ssh")
        .args([
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=5",
            "-p",
            &host.port.to_string(),
            &target,
            "echo dsh-nsh-ok && which dsh || true",
        ])
        .output();

    match output {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_owned();
            let has_dsh = stdout.lines().skip(1).any(|l| !l.trim().is_empty());
            Ok((has_dsh, host.fingerprint.clone(), stdout))
        }
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_owned();
            bail!("SSH probe failed: {stderr}")
        }
        Err(err) => bail!("ssh executable not available: {err}"),
    }
}

pub fn build_share_replay(
    transcript: &TranscriptState,
    ttl_days: u32,
) -> Result<ShareReplayPackage> {
    let transcript = redact::replay(transcript)?;
    let bytes = serde_json::to_vec(&transcript)?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    let checksum = format!("{:x}", hasher.finalize());
    Ok(ShareReplayPackage {
        format: "dsh-nsh-replay-v1".to_owned(),
        id: format!("share-{}", &checksum[..12]),
        title: if transcript.title.is_empty() {
            transcript.session_id.clone()
        } else {
            transcript.title.clone()
        },
        created_at: now_ms(),
        ttl_days,
        checksum_sha256: checksum,
        transcript,
    })
}

//! Native bridge to the execution host plugin owned by the local DSH process.
use crate::{service::DshNshService, types::RemoteHost};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::time::Duration;

pub(crate) fn kind(id: &str) -> Option<&str> {
    match id.split_once(':')?.0 {
        provider @ ("docker" | "wsl") => Some(provider),
        _ => None,
    }
}

pub(crate) async fn targets(
    service: &DshNshService,
    kind: &str,
    selected: Option<&str>,
) -> Result<Value> {
    ensure!(
        kind == "docker" || (kind == "wsl" && cfg!(windows)),
        "workspace/invalid-kind"
    );
    let status = service.runtime_status();
    let conn = service.host_connection().await?;
    ensure!(
        status.connected
            && !status.safe_mode
            && service.runtime.launch_token().as_deref() == Some(conn.launch_token.as_str())
            && super::enabled(&service.dsh_home, service.runtime.profile()),
        "workspace/local-only"
    );
    let reply = tokio::time::timeout(
        Duration::from_secs(18),
        conn.http_request(
            "POST",
            "/api/nsh-exec-host/targets",
            Some(json!({"kind": kind, "selected": selected})),
        ),
    )
    .await
    .context("workspace/discovery-timeout")??;
    if reply["ok"] != true {
        bail!(
            "{}",
            reply["error"]
                .as_str()
                .unwrap_or("workspace/discovery-error")
        );
    }
    ensure!(
        service.host_connection().await?.launch_token == conn.launch_token,
        "workspace/device-changed"
    );
    Ok(reply["value"].clone())
}

// No shell interpolation. Only the host returned by discovery can reach the PTY.
pub(crate) fn terminal(host: &RemoteHost, root: &str) -> Option<(&'static str, Vec<String>)> {
    let (bin, args) = match host.kind.as_str() {
        "docker" => (
            "docker",
            [
                "exec",
                "-it",
                "--workdir",
                root,
                &host.address,
                "/bin/sh",
                "-l",
            ],
        ),
        "wsl" => (
            "wsl.exe",
            [
                "--distribution",
                &host.address,
                "--cd",
                root,
                "--exec",
                "/bin/sh",
                "-l",
            ],
        ),
        _ => return None,
    };
    Some((bin, args.into_iter().map(str::to_owned).collect()))
}

#[test]
fn local_terminals_use_exact_target_and_cwd() -> Result<()> {
    let mut host = RemoteHost {
        id: "docker:abc".into(),
        name: "demo".into(),
        kind: "docker".into(),
        address: "abc".into(),
        port: 0,
        username: None,
        fingerprint: None,
        relay_url: None,
        has_dsh: false,
        connected: false,
        latency_ms: None,
    };
    let cwd = "/work/a b's";
    let (cmd, args) = terminal(&host, cwd).unwrap();
    assert_eq!(cmd, "docker");
    assert_eq!(
        args,
        ["exec", "-it", "--workdir", cwd, "abc", "/bin/sh", "-l"]
    );
    host.kind = "wsl".into();
    host.address = "Dev Linux".into();
    let (cmd, args) = terminal(&host, cwd).unwrap();
    assert_eq!(cmd, "wsl.exe");
    assert_eq!(
        args,
        [
            "--distribution",
            "Dev Linux",
            "--cd",
            cwd,
            "--exec",
            "/bin/sh",
            "-l"
        ]
    );
    host.kind = "ssh".into();
    assert!(terminal(&host, cwd).is_none());
    assert!(kind("config:docker").is_none());
    Ok(())
}

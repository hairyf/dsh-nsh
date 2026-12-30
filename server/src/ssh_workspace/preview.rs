//! Native OpenSSH port forwarding (`ssh -N -L`) for remote port previews.
//! No remote Python proxy or custom binary mux required.
use super::{RemoteHost, password, ssh_args};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{net::TcpListener, path::Path, process::Stdio, time::Duration};
use tokio::{
    process::{Child, Command},
    time::sleep,
};

pub(super) struct Forward {
    child: Child,
}

impl Drop for Forward {
    fn drop(&mut self) {
        let _ = self.child.start_kill();
    }
}

pub(super) fn target_host(family: u8) -> &'static str {
    match family {
        6 => "[::1]",
        4 => "127.0.0.1",
        _ => "localhost",
    }
}

pub(super) async fn start(
    host: &RemoteHost,
    config: Option<&Path>,
    broker: Option<&password::Broker>,
    remote_port: u16,
    family: u8,
) -> Result<(Forward, Value)> {
    ensure!(remote_port > 0, "ssh/invalid-port");
    let local_port = {
        let probe = TcpListener::bind(("127.0.0.1", 0)).context("ssh/preview-bind")?;
        probe.local_addr()?.port()
    };
    let spec = format!(
        "127.0.0.1:{local_port}:{}:{remote_port}",
        target_host(family)
    );
    let mut args = ssh_args(host, config, broker.is_some(), false);
    // Replace ClearAllForwardings=yes (not needed on this dedicated forward process)
    // by passing ExitOnForwardFailure + -N -L before the host argument.
    let mut filtered = Vec::with_capacity(args.len() + 6);
    let mut iter = args.drain(..);
    while let Some(arg) = iter.next() {
        if arg == "-o" {
            if let Some(opt) = iter.next() {
                if opt == "ClearAllForwardings=yes" {
                    continue;
                }
                filtered.push(arg);
                filtered.push(opt);
            }
        } else {
            filtered.push(arg);
        }
    }
    filtered.extend([
        "-N".into(),
        "-o".into(),
        "ExitOnForwardFailure=yes".into(),
        "-L".into(),
        spec,
        "--".into(),
        host.address.clone(),
    ]);

    let mut cmd = Command::from(crate::install::background_command("ssh"));
    cmd.args(&filtered)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if let Some(b) = broker {
        for (k, v) in b.askpass_envs() {
            cmd.env(k, v);
        }
    }
    let mut child = cmd.spawn().context("ssh/preview-unavailable")?;
    // Brief check so immediate OpenSSH config/bind failures surface right away.
    sleep(Duration::from_millis(80)).await;
    if let Some(status) = child.try_wait()? {
        anyhow::bail!("ssh/preview-unavailable: ssh exited with {status}");
    }
    let id = uuid::Uuid::new_v4().to_string();
    Ok((
        Forward { child },
        json!({ "id": id, "localPort": local_port }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forward_target_preserves_explicit_address_family() {
        assert_eq!(target_host(6), "[::1]");
        assert_eq!(target_host(4), "127.0.0.1");
        assert_eq!(target_host(0), "localhost");
    }
}

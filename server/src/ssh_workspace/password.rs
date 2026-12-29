//! Only the OpenSSH askpass subprocess may obtain the one-use login secret.
//! Neither the DSH engine nor its SSH transport ever receives the password.
use super::{RemoteHost, TIMEOUT};
use anyhow::{Context, Result, ensure};
use serde_json::Value;
use std::{path::Path, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    process::Command,
    task::JoinHandle,
    time::timeout,
};
use zeroize::Zeroizing;

pub(super) struct Login {
    task: JoinHandle<()>,
    pub destination: String,
}

impl Drop for Login {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub(super) fn take(params: &mut Value) -> Result<Option<Zeroizing<String>>> {
    let Some(value) = params.get_mut("password") else {
        return Ok(None);
    };
    let Value::String(raw) = value.take() else {
        anyhow::bail!("ssh/invalid-password")
    };
    let password = Zeroizing::new(raw);
    ensure!(
        !password.is_empty() && password.len() <= 1023 && !password.contains(['\r', '\n', '\0']),
        "ssh/invalid-password"
    );
    Ok(Some(password))
}

pub(super) fn ticket() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

pub(super) async fn prepare(
    cmd: &mut Command,
    host: &RemoteHost,
    file: Option<&Path>,
    password: Zeroizing<String>,
    node: &Path,
    dir: &Path,
) -> Result<Login> {
    ensure!(node.is_file(), "ssh/askpass-node-missing");
    let mut query = super::ssh_base(host, file, super::Auth::Password)?;
    let output = timeout(
        Duration::from_secs(8),
        query
            .arg("-G")
            .arg("--")
            .arg(&host.address)
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .context("ssh/config-timeout")??;
    ensure!(output.status.success(), "ssh/invalid-config");
    // Only expose the fields the execution-host provider reads from ssh -G.
    // A ProxyCommand or SetEnv entry can contain unrelated secrets.
    let raw = String::from_utf8_lossy(&output.stdout);
    let mut destination = String::new();
    let mut prompt = None;
    let mut user = None;
    for line in raw.lines() {
        let Some((key, value)) = line.split_once(' ') else {
            continue;
        };
        match key {
            "hostname" => prompt = Some(value),
            "user" => {
                user = Some(value);
                continue;
            }
            "port" | "hostkeyalias" | "userknownhostsfile" | "globalknownhostsfile" => (),
            _ => continue,
        }
        destination.push_str(line);
        destination.push('\n');
    }
    let prompt = format!(
        "{}@{}'s password: ",
        user.context("ssh/no-user")?,
        prompt.context("ssh/no-host")?
    );
    let script = dir.join("askpass.cjs");
    crate::store::write_atomic(&script, include_bytes!("../runtime/askpass.cjs"), true)?;
    let path = script.to_string_lossy().replace('\\', "/");
    ensure!(
        !path.contains(['"', '\n', '\r']),
        "ssh/invalid-askpass-path"
    );
    let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
    let token = ticket();
    cmd.env("SSH_ASKPASS", node)
        .env("SSH_ASKPASS_REQUIRE", "force")
        .env("DISPLAY", "nsh:0")
        .env("LC_ALL", "C")
        .env("NODE_OPTIONS", format!("--require=\"{path}\""))
        .env("NSH_ASKPASS_PROMPT", prompt)
        .env(
            "NSH_ASKPASS_PORT",
            listener.local_addr()?.port().to_string(),
        )
        .env("NSH_ASKPASS_TICKET", &token);
    let task = tokio::spawn(async move {
        let _ = timeout(TIMEOUT, async {
            while let Ok((mut peer, _)) = listener.accept().await {
                let mut provided = [0u8; 64];
                if matches!(
                    timeout(Duration::from_secs(1), peer.read_exact(&mut provided)).await,
                    Ok(Ok(_))
                ) && provided == token.as_bytes()
                {
                    let _ = peer.write_all(password.as_bytes()).await;
                    let _ = peer.write_all(b"\n").await;
                    let _ = peer.shutdown().await;
                    break;
                }
            }
        })
        .await;
    });
    Ok(Login { task, destination })
}

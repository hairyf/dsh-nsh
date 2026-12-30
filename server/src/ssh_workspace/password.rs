//! In-memory loopback SSH_ASKPASS broker for password-authenticated workspaces.
//! The password stays in Zeroizing memory while the workspace is open and is
//! zeroed immediately on disconnect; only the random loopback route is written.
use super::RemoteHost;
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    task::JoinHandle,
    time::timeout,
};
use zeroize::Zeroizing;

pub(super) struct Broker {
    task: JoinHandle<()>,
    route_path: Option<PathBuf>,
    control_path: Option<PathBuf>,
    pub port: u16,
    pub ticket: String,
    pub prompt: String,
    pub askpass_script: String,
    pub destination: String,
    pub node: PathBuf,
}

impl Drop for Broker {
    fn drop(&mut self) {
        self.task.abort();
        if let Some(path) = &self.route_path {
            let _ = std::fs::remove_file(path);
        }
        if let Some(ctrl) = &self.control_path {
            let _ = std::fs::remove_file(ctrl);
        }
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

impl Broker {
    pub(super) async fn start(
        host: &RemoteHost,
        file: Option<&Path>,
        password: Zeroizing<String>,
        node: PathBuf,
        dir: &Path,
    ) -> Result<Self> {
        ensure!(node.is_file(), "ssh/askpass-node-missing");
        let mut query = super::ssh_base(host, file, true)?;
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
        // Expose only fields DSH reads from ssh -G. Never leak ProxyCommand/SetEnv.
        let raw = String::from_utf8_lossy(&output.stdout);
        let mut destination = String::new();
        let mut prompt_host = None;
        let mut user = None;
        for line in raw.lines() {
            let Some((key, value)) = line.split_once(' ') else {
                continue;
            };
            match key {
                "hostname" => prompt_host = Some(value),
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
            prompt_host.context("ssh/no-host")?
        );
        let script = dir.join("askpass.cjs");
        crate::store::write_atomic(&script, include_bytes!("../runtime/askpass.cjs"), true)?;
        let askpass_script = script.to_string_lossy().replace('\\', "/");
        ensure!(
            !askpass_script.contains(['"', '\n', '\r']),
            "ssh/invalid-askpass-path"
        );
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = listener.local_addr()?.port();
        let tok = ticket();
        let expected = tok.clone();
        let task = tokio::spawn(async move {
            let secret = password;
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let mut given = vec![0u8; expected.len()];
                if timeout(Duration::from_secs(5), stream.read_exact(&mut given))
                    .await
                    .is_ok_and(|r| r.is_ok())
                    && constant_time_eq(&given, expected.as_bytes())
                {
                    let _ = stream.write_all(secret.as_bytes()).await;
                    let _ = stream.write_all(b"\n").await;
                    let _ = stream.shutdown().await;
                }
            }
        });
        Ok(Self {
            task,
            route_path: None,
            control_path: None,
            port,
            ticket: tok,
            prompt,
            askpass_script,
            destination,
            node,
        })
    }

    pub(super) fn publish_route(
        &mut self,
        dir: &Path,
        alias: &str,
        address: &str,
        config_file: Option<&Path>,
    ) -> Result<()> {
        let route_path = dir.join(format!("{alias}.json"));
        #[cfg(unix)]
        let control_path = Some(dir.join(format!("ctrl-{}.sock", &alias[..16.min(alias.len())])));
        #[cfg(not(unix))]
        let control_path: Option<PathBuf> = None;

        let payload = json!({
            "port": self.port,
            "ticket": self.ticket,
            "prompt": self.prompt,
            "askpassScript": self.askpass_script,
            "destination": self.destination,
            "address": address,
            "configFile": config_file.map(|p| p.to_string_lossy().into_owned()),
            "controlPath": control_path.as_ref().map(|p| p.to_string_lossy().into_owned()),
        });
        crate::store::write_atomic(&route_path, serde_json::to_vec(&payload)?.as_slice(), true)?;
        self.route_path = Some(route_path);
        self.control_path = control_path;
        Ok(())
    }

    pub(super) fn askpass_envs(&self) -> Vec<(String, String)> {
        vec![
            (
                "SSH_ASKPASS".into(),
                self.node.to_string_lossy().into_owned(),
            ),
            ("SSH_ASKPASS_REQUIRE".into(), "force".into()),
            ("DISPLAY".into(), "nsh:0".into()),
            ("LC_ALL".into(), "C".into()),
            (
                "NODE_OPTIONS".into(),
                format!("--require=\"{}\"", self.askpass_script),
            ),
            ("NSH_ASKPASS_PROMPT".into(), self.prompt.clone()),
            ("NSH_ASKPASS_PORT".into(), self.port.to_string()),
            ("NSH_ASKPASS_TICKET".into(), self.ticket.clone()),
        ]
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

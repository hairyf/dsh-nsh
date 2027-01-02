//! Each transport owns its own listener and clients. Their only upstream is
//! the owned host's dedicated Noise socket.
mod download;
mod iroh;

use crate::remote::{
    gateway::{custom_tunnel_url, tunnel_pairing},
    gateway_client::tunnel::{config, forward},
};
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, Stdio},
    time::Duration,
};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{mpsc, watch},
    task::{JoinHandle, JoinSet},
    time::timeout,
};

#[derive(Debug)]
enum Status {
    Off,
    Downloading(u64),
    Verifying,
    Starting,
    Ready(String),
    RateLimited(u64),
    Failed(&'static str),
}

pub(super) struct Tunnel {
    home: PathBuf,
    root: PathBuf,
    target: u16,
    port: u16,
    custom: Option<String>,
    channels: [Channel; 3],
    // Last command's channel for clients that only understand `tunnel`.
    selected: &'static str,
}

struct Channel {
    mode: &'static str,
    status: watch::Receiver<Status>,
    shutdown: Option<watch::Sender<bool>>,
    task: Option<JoinHandle<()>>,
}

impl Drop for Channel {
    fn drop(&mut self) {
        if let Some(stop) = self.shutdown.take() {
            let _ = stop.send(true);
        }
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

fn settings(home: &Path) -> PathBuf {
    home.join("dsh-runtimes/pairing-tunnel.json")
}

async fn listen(port: u16) -> std::io::Result<TcpListener> {
    TcpListener::bind(("127.0.0.1", port)).await
}

impl Tunnel {
    pub(super) async fn new(home: &Path, root: &Path, target: u16) -> Result<Self> {
        let saved: Value = std::fs::read(settings(home))
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();
        let custom = saved["url"]
            .as_str()
            .and_then(|s| custom_tunnel_url(s).ok());
        let port = saved["port"]
            .as_u64()
            .and_then(|n| u16::try_from(n).ok())
            .filter(|p| *p >= 1024)
            .unwrap_or(0);
        let socket = match listen(port).await {
            Ok(socket) => socket,
            Err(_) => listen(0).await?,
        };
        Ok(Self {
            home: home.to_owned(),
            root: root.to_owned(),
            target,
            port: socket.local_addr()?.port(),
            custom,
            selected: "quick",
            channels: ["iroh", "quick", "custom"].map(|mode| Channel {
                mode,
                status: watch::channel(Status::Off).1,
                shutdown: None,
                task: None,
            }),
        })
    }

    pub(super) async fn configure(&mut self, params: &Value) -> Result<()> {
        let stopping = params["mode"] == "stop";
        let name = match params.get("target") {
            Some(target) if stopping => target.as_str(),
            None if stopping => Some(self.selected),
            None => params["mode"].as_str(),
            Some(_) => None,
        };
        let channel = self
            .channels
            .iter_mut()
            .find(|c| Some(c.mode) == name)
            .context("gateway/bad-request")?;
        let mode = channel.mode;
        if matches!(*channel.status.borrow(), Status::RateLimited(until) if until > crate::types::now_ms())
        {
            self.selected = mode;
            return Ok(());
        }
        if stopping {
            channel.stop().await;
            self.selected = mode;
            return Ok(());
        }
        let url = if mode == "custom" {
            Some(custom_tunnel_url(
                params["url"].as_str().context("gateway/tunnel-address")?,
            )?)
        } else {
            None
        };
        if channel
            .task
            .as_ref()
            .is_some_and(|task| !task.is_finished())
        {
            if mode != "custom" {
                self.selected = mode;
                return Ok(());
            }
            bail!("gateway/tunnel-busy");
        }
        if let Some(url) = &url {
            crate::store::write_atomic(
                &settings(&self.home),
                &serde_json::to_vec(&json!({"port":self.port,"url":url}))?,
                true,
            )
            .context("gateway/tunnel-save")?;
            self.custom = Some(url.clone());
        }
        let home = self.home.clone();
        let root = self.root.clone();
        let port = self.port;
        let target = self.target;
        self.selected = mode;
        let (tx, rx) = watch::channel(Status::Starting);
        channel.status = rx;
        let (stop_tx, stop_rx) = watch::channel(false);
        channel.shutdown = Some(stop_tx);
        channel.task = Some(tokio::spawn(async move {
            let run = async {
                if mode == "iroh" {
                    return iroh::serve(&root, target, &tx, stop_rx).await;
                }
                if let Some(url) = url {
                    let listener = listen(port).await.context("bind")?;
                    let tcp = url.starts_with("tcp://");
                    tx.send_replace(Status::Ready(url));
                    serve(listener, target, tcp).await
                } else {
                    // Leave the persisted custom port available even when Quick starts first.
                    let mut listener = listen(0).await.context("bind")?;
                    if listener.local_addr()?.port() == port {
                        listener = listen(0).await.context("bind")?;
                    }
                    let quick_port = listener.local_addr()?.port();
                    tokio::select! {
                        result = serve(listener, target, false) => result,
                        result = quick(&home, quick_port, &tx) => result,
                    }
                }
            };
            if let Err(error) = run.await {
                let code = match error.to_string().as_str() {
                    "download" => "download",
                    "verify" => "verify",
                    "unsupported" => "unsupported",
                    "bind" => "bind",
                    "disconnected" => "disconnected",
                    "rate-limit" => {
                        tx.send_replace(Status::RateLimited(crate::types::now_ms() + 60_000));
                        return;
                    }
                    _ => "start",
                };
                tx.send_replace(Status::Failed(code));
            }
        }));
        Ok(())
    }

    pub(super) fn view(&self, mut state: Value) -> Result<Value> {
        let installed = download::installed(&self.home).is_some();
        for channel in &self.channels {
            let mut info = json!({"mode":channel.mode, "localPort":self.port,
                "customUrl":self.custom, "installed":installed});
            channel.describe(&mut info, &state["pairing"]);
            if channel.mode == self.selected {
                state["tunnel"] = info.clone();
            }
            state["tunnels"][channel.mode] = info;
        }
        Ok(state)
    }
}

impl Channel {
    async fn stop(&mut self) {
        if let Some(stop) = self.shutdown.take() {
            let _ = stop.send(true);
        }
        if let Some(mut task) = self.task.take() {
            if self.mode != "iroh" || timeout(Duration::from_secs(2), &mut task).await.is_err() {
                task.abort();
                let _ = task.await;
            }
        }
        self.status = watch::channel(Status::Off).1;
    }

    fn describe(&self, info: &mut Value, pairing: &Value) {
        let status = self.status.borrow();
        let phase = match &*status {
            Status::Off => "off",
            Status::Downloading(percent) => {
                info["percent"] = json!(percent);
                "downloading"
            }
            Status::Verifying => "verifying",
            Status::Starting => "starting",
            Status::RateLimited(until) => {
                info["error"] = json!("rate-limit");
                info["retryAt"] = json!(until);
                "error"
            }
            Status::Failed(code) => {
                info["error"] = json!(code);
                "error"
            }
            Status::Ready(url) => {
                info["url"] = json!(
                    url.split_once("?via=")
                        .map_or(url.as_str(), |(base, _)| base)
                );
                match tunnel_pairing(pairing, url) {
                    Ok(code) => info["pairing"] = code,
                    Err(_) => info["error"] = json!("pairing"),
                }
                "ready"
            }
        };
        info["status"] = json!(phase);
    }
}

async fn serve(listener: TcpListener, target: u16, tcp: bool) -> Result<()> {
    let mut clients = JoinSet::new();
    loop {
        tokio::select! {
            Some(_) = clients.join_next() => (),
            result = listener.accept() => {
                let (mut client, _) = result?;
                if clients.len() >= 64 { continue; }
                clients.spawn(async move {
                    let upstream = || TcpStream::connect(("127.0.0.1", target));
                    if tcp {
                        tokio::io::copy_bidirectional(&mut client, &mut upstream().await?).await?;
                    } else {
                        let socket = timeout(Duration::from_secs(10), tokio_tungstenite::accept_async_with_config(client, Some(config()))).await??;
                        forward(socket, upstream().await?).await?;
                    }
                    Ok::<_, anyhow::Error>(())
                });
            }
        }
    }
}

struct Connector(Child);
impl Drop for Connector {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn quick_url(line: &str) -> Option<String> {
    let (_, tail) = line.split_once("https://")?;
    let host = tail.split_whitespace().next()?;
    let label = host.strip_suffix(".trycloudflare.com")?;
    (!label.is_empty()
        && label != "api"
        && label
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
    .then(|| format!("wss://{host}/"))
}

fn allocation_limited(line: &str) -> bool {
    let mut previous = "";
    let mut fields = line
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|field| !field.is_empty());
    while let Some(field) = fields.next() {
        if field == "429"
            && (previous.eq_ignore_ascii_case("status")
                || fields.clone().take(3).eq(["Too", "Many", "Requests"]))
        {
            return true;
        }
        previous = field;
    }
    false
}

async fn quick(home: &Path, port: u16, tx: &watch::Sender<Status>) -> Result<()> {
    let binary = download::ensure(home, tx).await?;
    tx.send_replace(Status::Starting);
    // Isolate Quick Tunnel from the user's named tunnels, tokens and ingress rules.
    let work = tempfile::tempdir()?;
    let config = work.path().join("config.yml");
    std::fs::write(&config, "{}\n")?;
    let mut cmd = crate::install::background_command(binary);
    cmd.current_dir(work.path())
        .env_clear()
        .env("HOME", work.path())
        .env("USERPROFILE", work.path())
        .args(["tunnel", "--no-autoupdate", "--config"])
        .arg(config)
        .args(["--url", &format!("http://127.0.0.1:{port}")])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.env(
        "SystemRoot",
        std::env::var_os("SystemRoot").context("SystemRoot")?,
    );
    let mut process = Connector(cmd.spawn()?);
    #[cfg(windows)]
    let _job = crate::runtime::own_process_tree(&process.0)?;
    let stderr = process.0.stderr.take().context("no output")?;
    let (lines, mut output) = mpsc::channel(32);
    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if lines.blocking_send(line).is_err() {
                break;
            }
        }
    });
    let deadline = tokio::time::sleep(Duration::from_secs(60));
    tokio::pin!(deadline);
    let mut url = None;
    let mut registered = false;
    loop {
        tokio::select! {
            _ = &mut deadline, if !registered => bail!("start"),
            line = output.recv() => {
                let Some(line) = line else { bail!(if registered {"disconnected"} else {"start"}); };
                if url.is_none() {
                    if allocation_limited(&line) { bail!("rate-limit"); }
                    url = quick_url(&line);
                }
                if line.contains("Registered tunnel connection") {
                    let endpoint = url.clone().context("missing URL")?;
                    registered = true;
                    tx.send_replace(Status::Ready(endpoint));
                } else if registered && (line.contains("Connection terminated") || line.contains("Retrying connection")) {
                    registered = false;
                    deadline.as_mut().reset(tokio::time::Instant::now() + Duration::from_secs(60));
                    tx.send_replace(Status::Starting);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quick_requires_an_allocation_status_and_a_real_endpoint() {
        assert!(allocation_limited(
            "failed to request quick Tunnel: status 429"
        ));
        assert!(allocation_limited("HTTP/1.1 429 Too Many Requests"));
        assert!(!allocation_limited("status 4290"));
        assert!(!allocation_limited("status 502: rate limit warning"));
        assert_eq!(quick_url("https://api.trycloudflare.com"), None);
        assert_eq!(
            quick_url("| https://test-name.trycloudflare.com | ").as_deref(),
            Some("wss://test-name.trycloudflare.com/")
        );
    }

    #[tokio::test]
    async fn quick_cooldown_and_repeated_starts_preserve_other_channels() {
        let dir = tempfile::tempdir().unwrap();
        let mut tunnel = Tunnel::new(dir.path(), dir.path(), 0).await.unwrap();
        let until = crate::types::now_ms() + 60_000;
        tunnel.channels[1].status = watch::channel(Status::RateLimited(until)).1;
        tunnel.channels[0].status = watch::channel(Status::Starting).1;
        tunnel.channels[0].task = Some(tokio::spawn(std::future::pending()));
        let id = tunnel.channels[0].task.as_ref().unwrap().id();
        tunnel.configure(&json!({"mode":"quick"})).await.unwrap();
        tunnel.configure(&json!({"mode":"iroh"})).await.unwrap();
        assert_eq!(tunnel.channels[0].task.as_ref().unwrap().id(), id);
        assert!(tunnel.channels[1].task.is_none());
        let mut info = json!({});
        tunnel.channels[1].describe(&mut info, &Value::Null);
        assert_eq!(
            info,
            json!({"status":"error", "error":"rate-limit", "retryAt":until})
        );
    }
}

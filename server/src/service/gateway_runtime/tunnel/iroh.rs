//! Built-in iroh QUIC acceptor forwarding authenticated bidirectional streams
//! into the owned agent-host's loopback Noise socket.
use super::Status;
use crate::remote::{gateway::IROH_ALPN, gateway_client::tunnel::load_or_create_iroh_secret};
use anyhow::{Context, Result};
use futures_util::StreamExt;
use iroh::Watcher;
use std::path::Path;
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::sync::watch;
use tokio::task::JoinSet;
use tokio::time::timeout;

pub(super) async fn serve(
    dir: &Path,
    target: u16,
    tx: &watch::Sender<Status>,
    mut shutdown: watch::Receiver<bool>,
) -> Result<()> {
    let secret = iroh::SecretKey::from_bytes(&load_or_create_iroh_secret(dir).context("start")?);
    // Reuse the last successful port so a phone with cached LAN hints can
    // reconnect after a desktop restart even while public discovery is down.
    let saved_port = dir.join("iroh-port");
    let port = std::fs::read_to_string(&saved_port)
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .filter(|p| *p >= 1024);
    let builder = || {
        iroh::Endpoint::builder(iroh::endpoint::presets::N0)
            .secret_key(secret.clone())
            .alpns(vec![IROH_ALPN.to_vec()])
    };
    let previous = match port {
        Some(port) => builder()
            .bind_addr((std::net::Ipv4Addr::UNSPECIFIED, port))?
            .bind()
            .await
            .ok(),
        None => None,
    };
    let endpoint = match previous {
        Some(endpoint) => endpoint,
        None => builder().bind().await.context("start")?,
    };
    if let Some(socket) = endpoint.bound_sockets().into_iter().find(|s| s.is_ipv4())
        && Some(socket.port()) != port
    {
        let _ = crate::store::write_atomic(&saved_port, socket.port().to_string().as_bytes(), true);
    }
    let mut addresses = endpoint.watch_addr().stream();
    let deadline = tokio::time::sleep(Duration::from_secs(20));
    tokio::pin!(deadline);
    let mut ready = false;
    let mut clients = JoinSet::new();
    let mut outcome = Ok(());
    loop {
        tokio::select! {
            _ = shutdown.changed() => break,
            _ = &mut deadline, if !ready => {
                outcome = Err(anyhow::anyhow!("start"));
                break;
            }
            Some(addr) = addresses.next() => {
                // A reachable LAN interface can serve phones immediately. Add
                // the home relay to subsequent codes as soon as it is known.
                let mut hints: Vec<_> = addr.ip_addrs()
                    .filter(|socket| matches!(socket.ip(), std::net::IpAddr::V4(ip) if ip.is_private()) && socket.port() != 0)
                    .take(4)
                    .map(ToString::to_string)
                    .collect();
                if let Some(host) = addr.relay_urls().next().and_then(|url| url.host_str()) {
                    hints.push(host.to_owned());
                }
                if !hints.is_empty() {
                    ready = true;
                    tx.send_replace(Status::Ready(format!("iroh://{}?via={}", addr.id, hints.join(","))));
                }
            }
            Some(_) = clients.join_next() => (),
            incoming = endpoint.accept() => {
                let Some(incoming) = incoming else {
                    outcome = Err(anyhow::anyhow!("disconnected"));
                    break;
                };
                if clients.len() >= 64 { continue; }
                clients.spawn(async move {
                    let conn = timeout(Duration::from_secs(15), incoming).await??;
                    serve_streams(conn, target).await;
                    Ok::<_, anyhow::Error>(())
                });
            }
        }
    }
    clients.abort_all();
    endpoint.close().await;
    outcome
}

async fn serve_streams(conn: iroh::endpoint::Connection, target: u16) {
    let mut streams = JoinSet::new();
    loop {
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(95)), if streams.is_empty() => break,
            Some(_) = streams.join_next() => (),
            incoming = conn.accept_bi(), if streams.len() < 4 => {
                let Ok((send, recv)) = incoming else { break };
                // Never reuse an authenticated loopback socket. Every stream
                // gets a fresh Noise exchange and checks the current grant.
                streams.spawn(async move {
                    let mut upstream = TcpStream::connect(("127.0.0.1", target)).await?;
                    let _ = upstream.set_nodelay(true);
                    let mut quic = tokio::io::join(recv, send);
                    tokio::io::copy_bidirectional(&mut quic, &mut upstream).await
                });
            }
        }
    }
}

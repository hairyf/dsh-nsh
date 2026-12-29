//! Built-in iroh QUIC acceptor forwarding authenticated bidirectional streams
//! into the owned agent-host's loopback Noise socket.
use super::Status;
use crate::remote::{
    gateway::IROH_ALPN,
    gateway_client::tunnel::load_or_create_iroh_secret,
};
use anyhow::{Context, Result, bail};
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
    let endpoint = iroh::Endpoint::builder(iroh::endpoint::presets::N0)
        .secret_key(secret)
        .alpns(vec![IROH_ALPN.to_vec()])
        .bind()
        .await
        .context("start")?;
    tokio::select! {
        _ = shutdown.changed() => {
            endpoint.close().await;
            return Ok(());
        }
        online = timeout(Duration::from_secs(20), endpoint.online()) => {
            if online.is_err() {
                endpoint.close().await;
                bail!("start");
            }
        }
    }
    tx.send_replace(Status::Ready(format!("iroh://{}", endpoint.id())));
    let mut clients = JoinSet::new();
    let mut outcome = Ok(());
    loop {
        tokio::select! {
            _ = shutdown.changed() => break,
            Some(_) = clients.join_next() => (),
            incoming = endpoint.accept() => {
                let Some(incoming) = incoming else {
                    outcome = Err(anyhow::anyhow!("disconnected"));
                    break;
                };
                if clients.len() >= 64 { continue; }
                clients.spawn(async move {
                    let conn = timeout(Duration::from_secs(15), incoming).await??;
                    let (send, recv) = timeout(Duration::from_secs(10), conn.accept_bi()).await??;
                    let mut upstream = TcpStream::connect(("127.0.0.1", target)).await?;
                    let _ = upstream.set_nodelay(true);
                    let mut quic = tokio::io::join(recv, send);
                    let _ = tokio::io::copy_bidirectional(&mut quic, &mut upstream).await;
                    Ok::<_, anyhow::Error>(())
                });
            }
        }
    }
    clients.abort_all();
    endpoint.close().await;
    outcome
}

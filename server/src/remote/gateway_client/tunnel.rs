//! WSS, TCP and iroh QUIC transports for the gateway byte stream.
//! WebSocket message boundaries need not coincide with the gateway's length prefixes.
use super::super::gateway::{IROH_ALPN, tunnel_url};
use anyhow::{Context, Result, anyhow, ensure};
use futures_util::{SinkExt, StreamExt};
use ring::rand::{SecureRandom, SystemRandom};
use std::io;
use std::path::Path;
use std::pin::Pin;
use std::task::{Context as TaskContext, Poll};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, ReadBuf};
use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_tungstenite::{
    WebSocketStream, connect_async_with_config,
    tungstenite::{Message, protocol::WebSocketConfig},
};

pub(crate) fn config() -> WebSocketConfig {
    WebSocketConfig::default()
        .max_frame_size(Some(256 * 1024))
        .max_message_size(Some(256 * 1024))
}

pub(crate) async fn forward<S, T>(socket: WebSocketStream<S>, stream: T) -> Result<()>
where
    S: AsyncRead + AsyncWrite + Unpin,
    T: AsyncRead + AsyncWrite + Unpin,
{
    let (mut send, mut receive) = socket.split();
    let (mut read, mut write) = tokio::io::split(stream);
    let inbound = async {
        while let Some(frame) = receive.next().await {
            match frame? {
                Message::Binary(data) => write.write_all(&data).await?,
                Message::Ping(_) | Message::Pong(_) => continue,
                Message::Close(_) => break,
                _ => anyhow::bail!("gateway/tunnel-protocol"),
            }
        }
        Ok(())
    };
    let outbound = async {
        let mut buf = [0; 16384];
        loop {
            let count = read.read(&mut buf).await?;
            if count == 0 {
                break;
            }
            send.send(Message::binary(buf[..count].to_vec())).await?;
        }
        Ok(())
    };
    tokio::select! { result = inbound => result, result = outbound => result }
}

fn decode_hex_32(text: &str) -> Option<[u8; 32]> {
    let trimmed = text.trim();
    if trimmed.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = u8::from_str_radix(&trimmed[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

fn encode_hex_32(bytes: &[u8; 32]) -> String {
    let mut out = String::with_capacity(64);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub(crate) fn random_secret_bytes() -> Result<[u8; 32]> {
    let mut bytes = [0u8; 32];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| anyhow!("gateway/iroh-rng"))?;
    Ok(bytes)
}

/// Persists a 32-byte Ed25519 secret key for stable iroh EndpointId identity.
pub(crate) fn load_or_create_iroh_secret(dir: &Path) -> Result<[u8; 32]> {
    let path = dir.join("iroh-secret.key");
    if let Ok(raw) = std::fs::read_to_string(&path)
        && let Some(bytes) = decode_hex_32(&raw)
    {
        return Ok(bytes);
    }
    let bytes = random_secret_bytes()?;
    crate::store::write_atomic(&path, encode_hex_32(&bytes).as_bytes(), true)
        .context("gateway/iroh-secret-save")?;
    Ok(bytes)
}

struct IrohStream {
    recv: iroh::endpoint::RecvStream,
    send: iroh::endpoint::SendStream,
    _conn: iroh::endpoint::Connection,
    endpoint: Option<iroh::Endpoint>,
}

impl Drop for IrohStream {
    fn drop(&mut self) {
        if let Some(ep) = self.endpoint.take() {
            tokio::spawn(async move {
                ep.close().await;
            });
        }
    }
}

impl AsyncRead for IrohStream {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut TaskContext<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut self.recv).poll_read(cx, buf)
    }
}

impl AsyncWrite for IrohStream {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut TaskContext<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        AsyncWrite::poll_write(Pin::new(&mut self.send), cx, buf)
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut TaskContext<'_>) -> Poll<io::Result<()>> {
        AsyncWrite::poll_flush(Pin::new(&mut self.send), cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut TaskContext<'_>) -> Poll<io::Result<()>> {
        AsyncWrite::poll_shutdown(Pin::new(&mut self.send), cx)
    }
}

pub(super) trait Transport: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Transport for T {}

pub(super) async fn connect(
    address: &str,
    iroh_secret: Option<[u8; 32]>,
) -> Result<Box<dyn Transport>> {
    if address.contains("://") {
        ensure!(tunnel_url(address)? == address, "gateway/tunnel-address");
    }
    if let Some(raw_id) = address.strip_prefix("iroh://") {
        let endpoint_id: iroh::EndpointId = raw_id
            .parse()
            .map_err(|_| anyhow!("gateway/tunnel-address"))?;
        let secret = iroh::SecretKey::from_bytes(&match iroh_secret {
            Some(bytes) => bytes,
            None => random_secret_bytes()?,
        });
        let endpoint = iroh::Endpoint::builder(iroh::endpoint::presets::N0)
            .secret_key(secret)
            .bind()
            .await
            .map_err(|_| anyhow!("gateway/tunnel-unreachable"))?;
        let conn = match timeout(
            Duration::from_secs(20),
            endpoint.connect(endpoint_id, IROH_ALPN),
        )
        .await
        {
            Ok(Ok(conn)) => conn,
            Ok(Err(_)) => {
                endpoint.close().await;
                anyhow::bail!("gateway/tunnel-unreachable");
            }
            Err(_) => {
                endpoint.close().await;
                anyhow::bail!("gateway/timeout");
            }
        };
        let (send, recv) = match timeout(Duration::from_secs(10), conn.open_bi()).await {
            Ok(Ok(pair)) => pair,
            Ok(Err(_)) => {
                endpoint.close().await;
                anyhow::bail!("gateway/tunnel-unreachable");
            }
            Err(_) => {
                endpoint.close().await;
                anyhow::bail!("gateway/timeout");
            }
        };
        return Ok(Box::new(IrohStream {
            recv,
            send,
            _conn: conn,
            endpoint: Some(endpoint),
        }));
    }
    if address.starts_with("wss://") {
        let (ws, _) = timeout(
            Duration::from_secs(15),
            connect_async_with_config(address, Some(config()), true),
        )
        .await
        .map_err(|_| anyhow!("gateway/timeout"))?
        .map_err(|_| anyhow!("gateway/tunnel-unreachable"))?;
        let (stream, bridge) = tokio::io::duplex(64 * 1024);
        // Closing the gateway stream also ends an idle WebSocket read.
        tokio::spawn(forward(ws, bridge));
        return Ok(Box::new(stream));
    }
    let target = address.strip_prefix("tcp://").unwrap_or(address);
    let stream = timeout(Duration::from_secs(5), TcpStream::connect(target))
        .await
        .map_err(|_| anyhow!("gateway/timeout"))??;
    let _ = stream.set_nodelay(true);
    Ok(Box::new(stream))
}

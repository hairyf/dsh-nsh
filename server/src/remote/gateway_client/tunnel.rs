//! WSS, TCP and iroh QUIC transports for the gateway byte stream.
//! WebSocket message boundaries need not coincide with the gateway's length prefixes.
use super::super::gateway::{IROH_ALPN, iroh_hints, tunnel_url};
use anyhow::{Context, Result, anyhow, ensure};
use futures_util::{SinkExt, StreamExt};
use ring::rand::{SecureRandom, SystemRandom};
use std::io;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex};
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

/// Keep one peer warm between pairing and the desktop's approval. Only QUIC
/// routing state is shared. Each stream starts its own gateway handshake.
pub(crate) struct IrohClient {
    root: PathBuf,
    warm: Arc<Mutex<Option<Arc<IrohLink>>>>,
}

struct IrohLink {
    endpoint: iroh::Endpoint,
    conn: iroh::endpoint::Connection,
}

impl IrohClient {
    pub fn new(dir: &Path) -> Self {
        Self {
            root: dir.to_owned(),
            warm: Arc::default(),
        }
    }

    async fn stream(&self, peer: iroh::EndpointAddr, retry: bool) -> Result<IrohStream> {
        let cached = self.warm.lock().unwrap().clone();
        let endpoint = match &cached {
            Some(link) => link.endpoint.clone(),
            None => {
                let bytes =
                    load_or_create_iroh_secret(&self.root).or_else(|_| random_secret_bytes())?;
                iroh::Endpoint::builder(iroh::endpoint::presets::N0)
                    .secret_key(iroh::SecretKey::from_bytes(&bytes))
                    .bind()
                    .await
                    .map_err(|_| anyhow!("gateway/tunnel-unreachable"))?
            }
        };
        let conn = match cached {
            Some(link)
                if !retry
                    && link.conn.remote_id() == peer.id
                    && link.conn.close_reason().is_none() =>
            {
                link.conn.clone()
            }
            _ => endpoint
                .connect(peer, IROH_ALPN)
                .await
                .map_err(|_| anyhow!("gateway/tunnel-unreachable"))?,
        };
        let (send, recv) = conn
            .open_bi()
            .await
            .map_err(|_| anyhow!("gateway/tunnel-unreachable"))?;
        let link = Arc::new(IrohLink { endpoint, conn });
        self.warm.lock().unwrap().replace(link.clone());
        let slot = Arc::downgrade(&self.warm);
        let saved = Arc::downgrade(&link);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(90)).await;
            if let (Some(slot), Some(saved)) = (slot.upgrade(), saved.upgrade()) {
                slot.lock()
                    .unwrap()
                    .take_if(|active| Arc::ptr_eq(active, &saved));
            }
        });
        Ok(IrohStream {
            recv,
            send,
            _link: link,
        })
    }
}

struct IrohStream {
    recv: iroh::endpoint::RecvStream,
    send: iroh::endpoint::SendStream,
    _link: Arc<IrohLink>,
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

pub(crate) trait Transport: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Transport for T {}

pub(super) fn websocket_transport(
    socket: WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>,
) -> Box<dyn Transport> {
    let (stream, bridge) = tokio::io::duplex(64 * 1024);
    // Closing the gateway stream also ends an idle WebSocket read.
    tokio::spawn(forward(socket, bridge));
    Box::new(stream)
}

// Apple TN3179: connecting a UDP socket can present the Local Network alert
// without sending a packet. Only use the validated LAN hints from this peer.
// A failed probe must never prevent iroh from using its relay.
fn prompt_for_local_network(peer: &iroh::EndpointAddr) {
    for address in peer.ip_addrs() {
        if let Ok(socket) = std::net::UdpSocket::bind((std::net::Ipv4Addr::UNSPECIFIED, 0)) {
            let _ = socket.connect(address);
        }
    }
}

async fn dial_with_local_access<T, F>(mut dial: impl FnMut() -> F) -> io::Result<T>
where
    F: Future<Output = io::Result<T>>,
{
    // iOS may reject the first socket before the user answers the alert.
    // Retry only the TCP dial, within the existing timeout, before sending credentials.
    for delay in [250, 500, 1000, 2000] {
        match dial().await {
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::PermissionDenied
                        | io::ErrorKind::HostUnreachable
                        | io::ErrorKind::NetworkUnreachable
                ) =>
            {
                tokio::time::sleep(Duration::from_millis(delay)).await;
            }
            result => return result,
        }
    }
    dial().await
}

pub(super) async fn connect(
    address: &str,
    iroh: &IrohClient,
    retry: bool,
) -> Result<Box<dyn Transport>> {
    let (address, hints) = match address.split_once("?via=") {
        Some((base, hints)) if base.starts_with("iroh://") => (base, iroh_hints(hints)?),
        _ => (address, Vec::new()),
    };
    if address.contains("://") {
        ensure!(tunnel_url(address)? == address, "gateway/tunnel-address");
    }
    if let Some(raw_id) = address.strip_prefix("iroh://") {
        let endpoint_id: iroh::EndpointId = raw_id
            .parse()
            .map_err(|_| anyhow!("gateway/tunnel-address"))?;
        let peer = iroh::EndpointAddr::from_parts(endpoint_id, hints);
        if cfg!(target_os = "ios") && !retry {
            prompt_for_local_network(&peer);
        }
        return Ok(Box::new(Box::pin(iroh.stream(peer, retry)).await?));
    }
    if address.starts_with("wss://") {
        let (ws, _) = timeout(
            Duration::from_secs(15),
            connect_async_with_config(address, Some(config()), true),
        )
        .await
        .map_err(|_| anyhow!("gateway/timeout"))?
        .map_err(|_| anyhow!("gateway/tunnel-unreachable"))?;
        return Ok(websocket_transport(ws));
    }
    let target = address.strip_prefix("tcp://").unwrap_or(address);
    let connection = async {
        if cfg!(target_os = "ios") && !address.starts_with("tcp://") {
            dial_with_local_access(|| TcpStream::connect(target)).await
        } else {
            TcpStream::connect(target).await
        }
    };
    let stream = timeout(Duration::from_secs(5), connection)
        .await
        .map_err(|_| anyhow!("gateway/timeout"))?
        .context("gateway/tcp-unreachable")?;
    let _ = stream.set_nodelay(true);
    Ok(Box::new(stream))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn ios_local_network_prompt_retries_only_route_errors() {
        let mut attempts = 0;
        let result = dial_with_local_access(|| {
            attempts += 1;
            std::future::ready(if attempts == 1 {
                Err(io::ErrorKind::HostUnreachable.into())
            } else {
                Ok(())
            })
        })
        .await;
        assert!(result.is_ok());
        assert_eq!(attempts, 2);
        let refused = dial_with_local_access(|| {
            attempts += 1;
            std::future::ready(Err::<(), _>(io::ErrorKind::ConnectionRefused.into()))
        })
        .await;
        assert_eq!(
            refused.unwrap_err().kind(),
            io::ErrorKind::ConnectionRefused
        );
        assert_eq!(attempts, 3);
    }

    #[test]
    fn ios_iroh_prompt_sends_no_datagrams() -> Result<()> {
        let receiver = std::net::UdpSocket::bind("127.0.0.1:0")?;
        receiver.set_nonblocking(true)?;
        let peer = iroh::EndpointAddr::new(iroh::SecretKey::from_bytes(&[1; 32]).public())
            .with_ip_addr(receiver.local_addr()?);
        prompt_for_local_network(&peer);
        assert_eq!(
            receiver.recv(&mut [0]).unwrap_err().kind(),
            io::ErrorKind::WouldBlock
        );
        Ok(())
    }

    #[tokio::test]
    #[ignore = "uses the normal iroh client endpoint with a loopback host"]
    async fn iroh_reuses_quic_but_not_the_pairing_stream() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let phone = IrohClient::new(dir.path());
        let desktop = iroh::Endpoint::builder(iroh::endpoint::presets::Minimal)
            .alpns(vec![IROH_ALPN.to_vec()])
            .bind()
            .await?;
        let port = desktop
            .bound_sockets()
            .into_iter()
            .find(|s| s.is_ipv4())
            .unwrap()
            .port();
        let peer = iroh::EndpointAddr::new(desktop.id())
            .with_ip_addr((std::net::Ipv4Addr::LOCALHOST, port).into());
        let receive = tokio::spawn(async move {
            let connection = desktop.accept().await.unwrap().await?;
            for expected in [1, 2] {
                let (mut send, mut recv) = connection.accept_bi().await?;
                let mut byte = [0];
                recv.read_exact(&mut byte).await?;
                assert_eq!(byte[0], expected);
                send.write_all(&byte).await?;
                send.finish()?;
            }
            Ok::<_, anyhow::Error>((desktop, connection))
        });
        for value in [1, 2] {
            timeout(Duration::from_secs(10), async {
                let mut stream = Box::pin(phone.stream(peer.clone(), false)).await?;
                stream.write_u8(value).await?;
                assert_eq!(stream.read_u8().await?, value);
                Ok::<_, anyhow::Error>(())
            })
            .await??;
        }
        let (desktop, _connection) = receive.await??;
        desktop.close().await;
        Ok(())
    }
}

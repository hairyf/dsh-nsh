//! Client for desktop gateway (`dnsh://pair?v=1&...`).
//! Speaks Noise IK + u16-framed multiplexed streams and exposes loopback forwarders.

use super::noise_ik::{NoiseIkInitiator, X25519KeyPair, decode_key_32};
use crate::types::{PairedComputer, now_ms};
use anyhow::{Context, Result, anyhow, bail, ensure};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;
use url::Url;

mod relay;
pub(crate) mod tunnel;

pub(crate) const PROLOGUE: &[u8] = b"dsh-go-gateway/1";
const FRAME_OPEN: u8 = 0;
const FRAME_DATA: u8 = 1;
const FRAME_END: u8 = 2;
const FRAME_RESET: u8 = 3;
const FRAME_CREDIT: u8 = 4;
const FRAME_PING: u8 = 5;
const FRAME_PONG: u8 = 6;
const FRAME_CLOSE: u8 = 7;
const FRAME_DEFLATED_DATA: u8 = 8;

const INITIAL_CREDIT: usize = 256 << 10;
const CHUNK_SIZE: usize = 16 << 10;
const CREDIT_BATCH: usize = 32 << 10;

#[derive(Debug, Clone)]
pub struct ParsedPairLink {
    pub key: String,
    pub secret: String,
    pub name: String,
    pub addresses: Vec<String>,
    pub relay: Option<String>,
}

pub fn parse_pair_link(raw: &str) -> Result<ParsedPairLink> {
    let trimmed = raw.trim();
    ensure!(super::gateway::valid_link(trimmed), "gateway/bad-link");
    let url = Url::parse(trimmed).context("invalid pairing link URL")?;
    ensure!(
        url.scheme().eq_ignore_ascii_case("dnsh")
            && url
                .host_str()
                .is_some_and(|h| h.eq_ignore_ascii_case("pair")),
        "expected dnsh://pair link"
    );
    let mut version = None;
    let mut key = None;
    let mut secret = None;
    let mut name = String::new();
    let mut addresses = Vec::new();
    let mut relay = None;
    let mut hints = None;
    for (k, v) in url.query_pairs() {
        match k.as_ref() {
            "v" => version = Some(v.into_owned()),
            "k" => key = Some(v.into_owned()),
            "s" => secret = Some(v.into_owned()),
            "n" => name = v.into_owned(),
            "a" => {
                for item in v.split(',') {
                    let s = item.trim();
                    if super::gateway::valid_address(s) {
                        addresses.push(s.to_owned());
                    }
                }
            }
            "t" => addresses.push(v.into_owned()),
            "i" => hints = Some(v.into_owned()),
            "r" => {
                if !v.trim().is_empty() {
                    relay = Some(v.trim().to_owned());
                }
            }
            _ => {}
        }
    }
    ensure!(version.as_deref() == Some("1"), "unsupported pair link version");
    let key = key.ok_or_else(|| anyhow!("missing host key in pairing link"))?;
    let secret = secret.ok_or_else(|| anyhow!("missing pairing secret in pairing link"))?;
    ensure!(!secret.is_empty(), "empty pairing secret");
    let _ = decode_key_32(&key)?;
    if let Some(hints) = hints {
        addresses[0].push_str(&format!("?via={hints}"));
    }
    Ok(ParsedPairLink {
        key,
        secret,
        name,
        addresses,
        relay,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayIdentity {
    pub private_key: String,
    pub public_key: String,
}

impl GatewayIdentity {
    pub fn load_or_create(root: &Path) -> Result<Self> {
        let path = root.join("gateway-identity.json");
        if path.exists()
            && let Ok(raw) = fs::read_to_string(&path)
            && let Ok(id) = serde_json::from_str::<Self>(&raw)
            && decode_key_32(&id.private_key).is_ok()
            && decode_key_32(&id.public_key).is_ok()
        {
            return Ok(id);
        }
        let kp = X25519KeyPair::generate()?;
        let id = Self {
            private_key: kp.private_key_b64(),
            public_key: kp.public_key_b64(),
        };
        fs::create_dir_all(root)?;
        fs::write(&path, serde_json::to_vec_pretty(&id)?)?;
        Ok(id)
    }

    pub fn keypair(&self) -> Result<X25519KeyPair> {
        let priv_bytes = decode_key_32(&self.private_key)?;
        Ok(X25519KeyPair::from_private_bytes(priv_bytes))
    }
}

#[derive(Clone)]
pub struct GatewayHostInfo {
    pub name: String,
    pub platform: String,
    pub token: String,
    session_token: Option<String>,
    approval_required: bool,
}

enum StreamEvent {
    Data(Vec<u8>),
    End,
    Reset,
    Credit(u32),
}

struct OutboundFrame {
    kind: u8,
    stream_id: u32,
    payload: Vec<u8>,
}

#[derive(Clone)]
pub struct GatewayClientSession {
    pub host: GatewayHostInfo,
    out_tx: mpsc::UnboundedSender<OutboundFrame>,
    streams: Arc<Mutex<HashMap<u32, mpsc::UnboundedSender<StreamEvent>>>>,
    next_stream_id: Arc<AtomicU32>,
    closed: Arc<AtomicBool>,
}

pub(crate) async fn read_frame<R: AsyncReadExt + Unpin>(reader: &mut R) -> Result<Vec<u8>> {
    let mut len_buf = [0u8; 2];
    reader.read_exact(&mut len_buf).await?;
    let len = u16::from_be_bytes(len_buf) as usize;
    let mut buf = vec![0u8; len];
    reader.read_exact(&mut buf).await?;
    Ok(buf)
}

pub(crate) async fn write_frame<W: AsyncWriteExt + Unpin>(
    writer: &mut W,
    payload: &[u8],
) -> Result<()> {
    ensure!(
        payload.len() <= u16::MAX as usize,
        "gateway frame too large"
    );
    let len = (payload.len() as u16).to_be_bytes();
    writer.write_all(&len).await?;
    writer.write_all(payload).await?;
    writer.flush().await?;
    Ok(())
}

fn decode_data(kind: u8, body: &[u8], deflate: bool) -> Option<Vec<u8>> {
    if kind == FRAME_DATA {
        return Some(body.to_vec());
    }
    if !deflate || kind != FRAME_DEFLATED_DATA || body.len() >= CHUNK_SIZE {
        return None;
    }
    let mut inflater = flate2::Decompress::new(false);
    let mut output = Vec::with_capacity(CHUNK_SIZE + 1);
    let status = inflater
        .decompress_vec(body, &mut output, flate2::FlushDecompress::Finish)
        .ok()?;
    (status == flate2::Status::StreamEnd
        && inflater.total_in() == body.len() as u64
        && !output.is_empty()
        && output.len() <= CHUNK_SIZE)
        .then_some(output)
}

impl GatewayClientSession {
    async fn connect_any(
        computer: &PairedComputer,
        identity: &GatewayIdentity,
        relay_token: Option<&str>,
        device_name: &str,
        platform: &str,
        pair_secret: Option<&str>,
        iroh: &tunnel::IrohClient,
    ) -> Result<(Self, Option<String>, Vec<JoinHandle<()>>)> {
        let mut last_err = anyhow!("no addresses provided");
        for addr in &computer.addresses {
            match Self::connect(
                addr,
                identity,
                &computer.public_key,
                device_name,
                platform,
                pair_secret,
                iroh,
            )
            .await
            {
                Ok((session, handles)) => return Ok((session, Some(addr.clone()), handles)),
                Err(err) => {
                    let msg = err.to_string();
                    if msg.contains("gateway/unknown")
                        || msg.contains("gateway/expired")
                        || msg.contains("gateway/version")
                    {
                        return Err(err);
                    }
                    last_err = err;
                }
            }
        }
        let Some(url) = &computer.relay_url else {
            return Err(last_err);
        };
        let stream = relay::connect(url, &computer.public_key, relay_token).await?;
        let (session, handles) = Self::handshake(
            stream,
            identity,
            &computer.public_key,
            device_name,
            platform,
            pair_secret,
            PROLOGUE,
        )
        .await?;
        Ok((session, None, handles))
    }

    pub async fn connect(
        address: &str,
        identity: &GatewayIdentity,
        host_key: &str,
        device_name: &str,
        platform: &str,
        pair_secret: Option<&str>,
        iroh: &tunnel::IrohClient,
    ) -> Result<(Self, Vec<JoinHandle<()>>)> {
        let attempt = |retry| async move {
            let stream = tunnel::connect(address, iroh, retry).await?;
            Self::handshake(
                stream,
                identity,
                host_key,
                device_name,
                platform,
                pair_secret,
                PROLOGUE,
            )
            .await
        };
        if !address.starts_with("iroh://") {
            return attempt(false).await;
        }
        // A stalled relay or an older single-stream host may leave a stale
        // QUIC path. Retry once, never on an authenticated rejection.
        let deadline = Duration::from_secs(15);
        match tokio::time::timeout(deadline, Box::pin(attempt(false))).await {
            Ok(Err(error))
                if error.to_string() == "gateway/timeout"
                    || error.to_string() == "gateway/tunnel-unreachable"
                    || error.is::<std::io::Error>() =>
            {
                ()
            }
            Ok(result) => return result,
            Err(_) => (),
        }
        tokio::time::timeout(deadline, Box::pin(attempt(true)))
            .await
            .map_err(|_| anyhow!("gateway/timeout"))?
    }

    pub(crate) async fn handshake(
        mut stream: Box<dyn tunnel::Transport>,
        identity: &GatewayIdentity,
        host_key: &str,
        device_name: &str,
        platform: &str,
        pair_secret: Option<&str>,
        prologue: &[u8],
    ) -> Result<(Self, Vec<JoinHandle<()>>)> {
        let remote_pub = decode_key_32(host_key)?;
        let kp = identity.keypair()?;
        let mut noise = NoiseIkInitiator::new(kp, remote_pub, prologue);
        let mut hello = json!({
            "v": 1,
            "name": device_name,
            "platform": platform,
            "acceptData": "deflate-raw",
        });
        if let Some(secret) = pair_secret {
            hello["pair"] = Value::String(secret.to_owned());
        }
        let msg1 = noise.write_handshake(&serde_json::to_vec(&hello)?)?;
        write_frame(&mut stream, &msg1).await?;

        let reply_ct = tokio::time::timeout(Duration::from_secs(10), read_frame(&mut stream))
            .await
            .map_err(|_| anyhow!("gateway/timeout"))??;
        let (reply_pt, mut transport) = noise.read_handshake(&reply_ct)?;
        let info: Value = serde_json::from_slice(&reply_pt)
            .context("invalid handshake JSON from desktop host")?;
        if let Some(err_code) = info.get("error").and_then(Value::as_str) {
            bail!("gateway/{err_code}");
        }
        ensure!(
            info.get("v").and_then(Value::as_u64) == Some(1),
            "gateway/version"
        );
        let deflate = info["sendData"] == "deflate-raw";
        let host = GatewayHostInfo {
            name: info.get("name").and_then(Value::as_str).unwrap_or("Desktop").to_owned(),
            platform: info.get("platform").and_then(Value::as_str).unwrap_or_default().to_owned(),
            session_token: info.get("sessionToken").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_owned),
            approval_required: info["sessionApprovalRequired"] == true,
            token: info.get("token").and_then(Value::as_str).unwrap_or_default().to_owned(),
        };

        let (mut rd, mut wr) = tokio::io::split(stream);
        let (out_tx, mut out_rx) = mpsc::unbounded_channel::<OutboundFrame>();
        let streams: Arc<Mutex<HashMap<u32, mpsc::UnboundedSender<StreamEvent>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let closed = Arc::new(AtomicBool::new(false));

        let mut send_cipher = transport.send;
        let closed_w = closed.clone();
        let writer_task = tokio::spawn(async move {
            while let Some(frame) = out_rx.recv().await {
                if closed_w.load(Ordering::Relaxed) {
                    break;
                }
                let mut plain = Vec::with_capacity(5 + frame.payload.len());
                plain.push(frame.kind);
                plain.extend_from_slice(&frame.stream_id.to_be_bytes());
                plain.extend_from_slice(&frame.payload);
                let Ok(ct) = send_cipher.encrypt(&plain) else {
                    break;
                };
                if write_frame(&mut wr, &ct).await.is_err() {
                    break;
                }
            }
            closed_w.store(true, Ordering::Relaxed);
        });

        let streams_r = streams.clone();
        let out_tx_r = out_tx.clone();
        let closed_r = closed.clone();
        let writer = writer_task.abort_handle();
        let reader_task = tokio::spawn(async move {
            while !closed_r.load(Ordering::Relaxed) {
                let Ok(ct) = read_frame(&mut rd).await else {
                    break;
                };
                let Ok(plain) = transport.recv.decrypt(&ct) else {
                    break;
                };
                if plain.len() < 5 {
                    continue;
                }
                let kind = plain[0];
                let id = u32::from_be_bytes([plain[1], plain[2], plain[3], plain[4]]);
                let body = &plain[5..];
                match kind {
                    FRAME_PING => {
                        let _ = out_tx_r.send(OutboundFrame {
                            kind: FRAME_PONG,
                            stream_id: 0,
                            payload: Vec::new(),
                        });
                    }
                    FRAME_PONG => {}
                    FRAME_CLOSE if id == 0 => break,
                    FRAME_DATA | FRAME_DEFLATED_DATA => {
                        let Some(data) = decode_data(kind, body, deflate) else {
                            break;
                        };
                        if let Some(tx) = streams_r.lock().unwrap().get(&id).cloned() {
                            let _ = tx.send(StreamEvent::Data(data));
                        }
                    }
                    FRAME_END => {
                        if let Some(tx) = streams_r.lock().unwrap().get(&id).cloned() {
                            let _ = tx.send(StreamEvent::End);
                        }
                    }
                    FRAME_RESET => {
                        if let Some(tx) = streams_r.lock().unwrap().remove(&id) {
                            let _ = tx.send(StreamEvent::Reset);
                        }
                    }
                    FRAME_CREDIT => {
                        if body.len() == 4 {
                            let delta = u32::from_be_bytes([body[0], body[1], body[2], body[3]]);
                            if let Some(tx) = streams_r.lock().unwrap().get(&id).cloned() {
                                let _ = tx.send(StreamEvent::Credit(delta));
                            }
                        }
                    }
                    _ => {}
                }
            }
            closed_r.store(true, Ordering::Relaxed);
            // A revoked session can still own out_tx. Release the write half
            // immediately so the relay observes EOF and closes its socket.
            writer.abort();
            streams_r.lock().unwrap().clear();
        });

        let session = Self {
            host,
            out_tx,
            streams,
            next_stream_id: Arc::new(AtomicU32::new(1)),
            closed,
        };
        // Host marks the connection active once a message decrypts.
        let _ = session.out_tx.send(OutboundFrame {
            kind: FRAME_PING,
            stream_id: 0,
            payload: Vec::new(),
        });
        Ok((session, vec![writer_task, reader_task]))
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Relaxed)
    }

    pub async fn bind_forwarder(&self, service: &'static str) -> Result<(u16, JoinHandle<()>)> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = listener.local_addr()?.port();
        let session = self.clone();
        let task = tokio::spawn(async move {
            loop {
                let Ok((socket, _)) = listener.accept().await else {
                    break;
                };
                if session.is_closed() {
                    break;
                }
                let s = session.clone();
                tokio::spawn(async move {
                    pipe_tcp_to_stream(s, service, socket).await;
                });
            }
        });
        Ok((port, task))
    }
}

async fn pipe_tcp_to_stream(session: GatewayClientSession, service: &str, socket: TcpStream) {
    let _ = socket.set_nodelay(true);
    let stream_id = session.next_stream_id.fetch_add(2, Ordering::Relaxed);
    let (ev_tx, mut ev_rx) = mpsc::unbounded_channel();
    session.streams.lock().unwrap().insert(stream_id, ev_tx);

    let open_payload = json!({ "service": service }).to_string().into_bytes();
    if session
        .out_tx
        .send(OutboundFrame {
            kind: FRAME_OPEN,
            stream_id,
            payload: open_payload,
        })
        .is_err()
    {
        session.streams.lock().unwrap().remove(&stream_id);
        return;
    }

    let (mut tcp_rd, mut tcp_wr) = socket.into_split();
    let (credit_tx, mut credit_rx) = mpsc::unbounded_channel::<usize>();
    let out_tx_r = session.out_tx.clone();
    let out_tx_w = session.out_tx.clone();
    let streams_cleanup = session.streams.clone();

    let writer = tokio::spawn(async move {
        let mut consumed = 0usize;
        while let Some(ev) = ev_rx.recv().await {
            match ev {
                StreamEvent::Data(data) => {
                    let len = data.len();
                    if tcp_wr.write_all(&data).await.is_err() {
                        let _ = out_tx_w.send(OutboundFrame {
                            kind: FRAME_RESET,
                            stream_id,
                            payload: b"client closed".to_vec(),
                        });
                        break;
                    }
                    consumed += len;
                    if consumed >= CREDIT_BATCH {
                        let _ = out_tx_w.send(OutboundFrame {
                            kind: FRAME_CREDIT,
                            stream_id,
                            payload: (consumed as u32).to_be_bytes().to_vec(),
                        });
                        consumed = 0;
                    }
                }
                StreamEvent::End => {
                    let _ = tcp_wr.shutdown().await;
                    break;
                }
                StreamEvent::Reset => break,
                StreamEvent::Credit(delta) => {
                    let _ = credit_tx.send(delta as usize);
                }
            }
        }
    });

    let mut available_credit = INITIAL_CREDIT;
    let mut buf = vec![0u8; CHUNK_SIZE];
    loop {
        while available_credit == 0 {
            match credit_rx.recv().await {
                Some(d) => available_credit = available_credit.saturating_add(d),
                None => break,
            }
        }
        if available_credit == 0 {
            break;
        }
        let max_read = buf.len().min(available_credit);
        match tcp_rd.read(&mut buf[..max_read]).await {
            Ok(0) => {
                let _ = out_tx_r.send(OutboundFrame {
                    kind: FRAME_END,
                    stream_id,
                    payload: Vec::new(),
                });
                break;
            }
            Ok(n) => {
                available_credit -= n;
                if out_tx_r
                    .send(OutboundFrame {
                        kind: FRAME_DATA,
                        stream_id,
                        payload: buf[..n].to_vec(),
                    })
                    .is_err()
                {
                    break;
                }
            }
            Err(_) => {
                let _ = out_tx_r.send(OutboundFrame {
                    kind: FRAME_RESET,
                    stream_id,
                    payload: b"tcp read error".to_vec(),
                });
                break;
            }
        }
    }

    let _ = writer.await;
    streams_cleanup.lock().unwrap().remove(&stream_id);
}

pub struct ActiveGatewayTunnel {
    pub computer_id: String,
    pub session: GatewayClientSession,
    tasks: Vec<JoinHandle<()>>,
}

impl Drop for ActiveGatewayTunnel {
    fn drop(&mut self) {
        self.session.closed.store(true, Ordering::Relaxed);
        self.session.streams.lock().unwrap().clear();
        for task in self.tasks.drain(..) {
            task.abort();
        }
    }
}

pub async fn connect_paired_computer(
    computer: &PairedComputer,
    identity: &GatewayIdentity,
    relay_token: Option<&str>,
    device_name: &str,
    platform: &str,
    pair_secret: Option<&str>,
    iroh: &tunnel::IrohClient,
) -> Result<(ActiveGatewayTunnel, u16, Option<String>)> {
    let (session, winning_addr, tasks) = GatewayClientSession::connect_any(
        computer,
        identity,
        relay_token,
        device_name,
        platform,
        pair_secret,
        iroh,
    )
    .await?;
    let (tunnel, port) = ActiveGatewayTunnel::start(&computer.id, session, tasks).await?;
    Ok((tunnel, port, winning_addr))
}

impl ActiveGatewayTunnel {
    pub(crate) async fn start(
        computer_id: &str,
        session: GatewayClientSession,
        tasks: Vec<JoinHandle<()>>,
    ) -> Result<(Self, u16)> {
        // Own the tasks before any fallible operation so a rejected request closes the tunnel.
        let mut tunnel = ActiveGatewayTunnel {
            computer_id: computer_id.to_owned(),
            session,
            tasks,
        };
        let (port, task) = tunnel.session.bind_forwarder("agents").await?;
        tunnel.tasks.push(task);
        Ok((tunnel, port))
    }
}

async fn desktop_token(port: u16, peer: &str) -> Result<String> {
    ensure!(!peer.is_empty() && peer.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.=".contains(&b)), "gateway/device-auth");
    let http = Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20)).build()?;
    let url = format!("http://127.0.0.1:{port}/dsh-go/v1/dsh");
    let cookie = format!("dsh-go-agents-auth={peer}");
    for start in [false, true] {
        let request = if start {
            http.post(&url).timeout(Duration::from_secs(75)).json(&json!({"action":"start"}))
        } else { http.get(&url) };
        let response = request.header(reqwest::header::COOKIE, &cookie).send().await
            .map_err(|_| anyhow!("gateway/desktop-unreachable"))?;
        match response.status().as_u16() {
            200 => (),
            401 | 403 => bail!("gateway/device-auth"),
            status => bail!("gateway/desktop-http-{status}"),
        }
        let info: Value = response.json().await.context("gateway/invalid-status")?;
        match info["running"].as_bool() {
            Some(true) => return info["token"].as_str().filter(|t| !t.is_empty())
                .map(str::to_owned).ok_or_else(|| anyhow!("gateway/missing-launch-token")),
            Some(false) if info["installed"] == false => bail!("gateway/sessions-unavailable"),
            Some(false) if !start && info["installed"] == true => continue,
            Some(false) => bail!("gateway/start-failed"),
            None => bail!("gateway/invalid-status"),
        }
    }
    bail!("gateway/start-failed")
}

impl ActiveGatewayTunnel {
    pub async fn open_dsh(&mut self, port: u16) -> Result<(String, String)> {
        ensure!(!self.session.host.approval_required, "gateway/approval-required");
        let token = match self.session.host.session_token.take() {
            Some(token) => token,
            None => desktop_token(port, &self.session.host.token).await?,
        };
        let (dsh_port, task) = self.session.bind_forwarder("dsh").await?;
        self.tasks.push(task);
        Ok((format!("http://127.0.0.1:{dsh_port}"), token))
    }
}

pub fn computer_id_from_key(public_key: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(public_key.as_bytes());
    let hex: String = digest[..6].iter().map(|b| format!("{b:02x}")).collect();
    format!("pc-{hex}")
}

pub fn touch_now() -> u64 {
    now_ms()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gateway_data_requires_negotiation_and_is_bounded_by_plaintext_credit() {
        use flate2::{Compression, write::DeflateEncoder};
        use std::io::Write;

        let compress = |len| {
            let mut encoder = DeflateEncoder::new(Vec::new(), Compression::fast());
            encoder.write_all(&vec![42; len]).unwrap();
            encoder.finish().unwrap()
        };
        let bytes = compress(CHUNK_SIZE);
        assert!(decode_data(FRAME_DEFLATED_DATA, &bytes, false).is_none());
        assert_eq!(
            decode_data(FRAME_DEFLATED_DATA, &bytes, true).unwrap(),
            vec![42; CHUNK_SIZE]
        );
        assert!(decode_data(FRAME_DEFLATED_DATA, &compress(CHUNK_SIZE + 1), true).is_none());
        assert!(decode_data(FRAME_DEFLATED_DATA, &bytes[..bytes.len() / 2], true).is_none());
        assert_eq!(decode_data(FRAME_DATA, &bytes, true), Some(bytes.clone()));
        assert_eq!(decode_data(FRAME_DATA, &bytes, false), Some(bytes));
    }

    #[tokio::test]
    async fn device_cookie_and_session_states() {
        use axum::{Router, routing::get, http::HeaderMap, Json};
        for (installed, expected) in [(false, "gateway/sessions-unavailable"), (true, "launch")] {
            let route = get(move |headers: HeaderMap| async move {
                assert_eq!(headers["cookie"], "dsh-go-agents-auth=peer");
                Json(json!({"running":false,"installed":installed}))
            }).post(move |headers: HeaderMap, Json(body): Json<Value>| async move {
                assert!(installed);
                assert_eq!(headers["cookie"], "dsh-go-agents-auth=peer");
                assert_eq!(body["action"], "start");
                Json(json!({"running":true,"token":"launch"}))
            });
            let socket = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = socket.local_addr().unwrap().port();
            let app = Router::new().route("/dsh-go/v1/dsh", route);
            let task = tokio::spawn(async move { axum::serve(socket, app).await.unwrap() });
            assert_eq!(desktop_token(port, "peer").await.unwrap_or_else(|e| e.to_string()), expected);
            task.abort();
        }
    }

    #[test]
    fn parses_valid_dnsh_pair_link() {
        let kp = X25519KeyPair::generate().unwrap();
        let link = format!(
            "dnsh://pair?v=1&k={}&s=c2VjcmV0&n=MyPC&a=192.168.5.8:61868,10.0.0.2:61868",
            kp.public_key_b64()
        );
        let parsed = parse_pair_link(&link).unwrap();
        assert_eq!(parsed.key, kp.public_key_b64());
        assert_eq!(parsed.secret, "c2VjcmV0");
        assert_eq!(parsed.name, "MyPC");
        assert_eq!(parsed.addresses, vec!["192.168.5.8:61868", "10.0.0.2:61868"]);

        let iroh_id = "0123456789abcdef".repeat(4);
        let iroh_link = format!(
            "dnsh://pair?v=1&k={}&s=c2VjcmV0&n=MyPC&t=iroh%3A%2F%2F{iroh_id}",
            kp.public_key_b64()
        );
        let parsed_iroh = parse_pair_link(&iroh_link).unwrap();
        assert_eq!(parsed_iroh.addresses, vec![format!("iroh://{iroh_id}")]);
    }
}

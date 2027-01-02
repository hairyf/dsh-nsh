//! DSH Remote v1 plugin.stream transport for the authenticated Link gateway.
use crate::remote::{
    gateway_client::{GatewayIdentity, read_frame, write_frame},
    noise_ik::{CipherState, NoiseIkInitiator, decode_key_32},
};
use anyhow::{Result, anyhow, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream, WriteHalf};
use tokio::task::JoinHandle;
use tokio::time::{Duration, Instant};
use uuid::Uuid;

const INVALID: &str = "gateway/tunnel-protocol";
const UNAVAILABLE: &str = "gateway/link-unavailable";
const VERSION: &str = "gateway/remote-version";
const CHUNK: usize = 24 * 1024;

struct Sender {
    output: WriteHalf<DuplexStream>,
    cipher: CipherState,
}

impl Sender {
    async fn request(&mut self, method: &str, params: Value) -> Result<String> {
        let id = Uuid::new_v4().to_string();
        let message = json!({
            "v": 1, "id": id, "type": "rpc.request", "timestamp": crate::types::now_ms(),
            "payload": {"method": method, "params": params}
        });
        let bytes = self.cipher.encrypt(&serde_json::to_vec(&message)?)?;
        write_frame(&mut self.output, &bytes).await?;
        Ok(id)
    }
}

pub(super) async fn open(
    mut channel: DuplexStream,
    identity: &GatewayIdentity,
    host_key: &str,
    host: &str,
    prologue: &[u8],
) -> Result<(DuplexStream, String, JoinHandle<()>)> {
    let mut noise = NoiseIkInitiator::new(identity.keypair()?, decode_key_32(host_key)?, prologue);
    write_frame(&mut channel, &noise.write_handshake(&[])?).await?;
    let (payload, transport) = noise.read_handshake(&read_frame(&mut channel).await?)?;
    ensure!(payload.is_empty(), INVALID);
    let (input, output) = tokio::io::split(channel);
    let mut sender = Sender {
        output,
        cipher: transport.send,
    };
    let mut receiver = Receiver {
        input,
        cipher: transport.recv,
    };
    let describe = sender
        .request("harness.transport.describe", json!({}))
        .await?;
    loop {
        let message = receiver.next().await?;
        let payload = &message["payload"];
        if payload["requestId"] != describe {
            continue;
        }
        ensure!(
            message["type"] == "rpc.response"
                && payload["result"]["capabilities"]
                    .as_array()
                    .is_some_and(|list| list.iter().any(|item| item == "plugin.stream.v1")),
            VERSION
        );
        break;
    }
    let id = Uuid::new_v4().to_string();
    let request = sender
        .request(
            "plugin.stream",
            json!({
                "op": "open", "id": id, "deviceId": host,
                "packageName": "dsh-nsh-link", "endpoint": "dsh-nsh-link/gateway"
            }),
        )
        .await?;
    let (mut stream, bridge) = tokio::io::duplex(64 * 1024);
    // The first event can arrive before the open response. Only expose the
    // gateway after the host has acknowledged the exact stream id.
    let (ready, opened) = tokio::sync::oneshot::channel();
    // Keep forwarding owned by this handshake until the caller accepts it.
    // Cancelling a dial must also close a stream waiting on the host's reply.
    let mut forwarding = Box::pin(receiver.forward(sender, bridge, id, request, ready));
    let header = tokio::select! {
        _ = &mut forwarding => bail!(UNAVAILABLE),
        result = async {
            opened.await.map_err(|_| anyhow!(UNAVAILABLE))?;
            read_frame(&mut stream).await.map_err(|_| anyhow!(UNAVAILABLE))
        } => result?,
    };
    let info: Value = serde_json::from_slice(&header)?;
    ensure!(info["v"] == 1, VERSION);
    let gateway_key = info["key"].as_str().ok_or_else(|| anyhow!(INVALID))?;
    decode_key_32(gateway_key)?;
    let task = tokio::spawn(async move {
        let _ = forwarding.await;
    });
    Ok((stream, gateway_key.to_owned(), task))
}

struct Receiver {
    input: tokio::io::ReadHalf<DuplexStream>,
    cipher: CipherState,
}

impl Receiver {
    async fn next(&mut self) -> Result<Value> {
        let bytes = read_frame(&mut self.input).await?;
        let message: Value = serde_json::from_slice(&self.cipher.decrypt(&bytes)?)?;
        ensure!(message["v"] == 1, INVALID);
        Ok(message)
    }

    async fn forward(
        mut self,
        mut sender: Sender,
        bridge: DuplexStream,
        id: String,
        opening: String,
        ready: tokio::sync::oneshot::Sender<()>,
    ) -> Result<()> {
        let (mut read, mut write) = tokio::io::split(bridge);
        let mut ready = Some(ready);
        let mut pending = Some(opening);
        let mut deadline = Instant::now() + Duration::from_secs(30);
        let mut incoming = 0u64;
        let mut outgoing = 0u64;
        let mut buf = vec![0; CHUNK];
        loop {
            // Keep an in-flight encrypted read alive across outbound writes.
            let next = self.next();
            tokio::pin!(next);
            let message = loop {
                tokio::select! {
                    result = &mut next => break result?,
                    _ = tokio::time::sleep_until(deadline), if pending.is_some() => bail!("gateway/timeout"),
                    count = read.read(&mut buf), if pending.is_none() => {
                        let count = count?;
                        if count == 0 { return Ok(()); }
                        let data = json!({"op":"data","id":id,"seq":outgoing,"bytes":STANDARD.encode(&buf[..count])});
                        pending = Some(sender.request("plugin.stream", data).await?);
                        deadline = Instant::now() + Duration::from_secs(30);
                        outgoing += 1;
                    }
                }
            };
            let payload = &message["payload"];
            match message["type"].as_str() {
                Some("rpc.error") => bail!(UNAVAILABLE),
                Some("rpc.response") => {
                    ensure!(payload["result"]["id"] == id, INVALID);
                    if pending
                        .as_ref()
                        .is_some_and(|request| payload["requestId"] == *request)
                    {
                        pending = None;
                        if let Some(ready) = ready.take() {
                            ready.send(()).map_err(|_| anyhow!(UNAVAILABLE))?;
                        }
                    }
                }
                Some("event") if payload["event"] == "plugin.stream.frame" => {
                    let data = &payload["data"];
                    ensure!(data["id"] == id, INVALID);
                    if data["op"] == "close" {
                        return Ok(());
                    }
                    ensure!(data["op"] == "data" && data["seq"] == incoming, INVALID);
                    let bytes =
                        STANDARD.decode(data["bytes"].as_str().ok_or_else(|| anyhow!(INVALID))?)?;
                    ensure!((1..=CHUNK).contains(&bytes.len()), INVALID);
                    write.write_all(&bytes).await?;
                    sender
                        .request("plugin.stream", json!({"op":"ack","id":id,"seq":incoming}))
                        .await?;
                    incoming += 1;
                }
                _ => (),
            }
        }
    }
}

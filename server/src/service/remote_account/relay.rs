//! DSH Remote v1 relay for NSH gateway sessions. The directory authenticates
//! membership. Noise authenticates each endpoint and protects the DSH streams.
use super::{Api, DshNshService, device, plugin_stream};
use crate::remote::gateway_client::{
    ActiveGatewayTunnel, GatewayClientSession, PROLOGUE, read_frame, tunnel, write_frame,
};
use crate::types::{PairedComputer, now_ms};
use anyhow::{Result, anyhow, bail, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::time::Duration;
use tokio::io::DuplexStream;
use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async_with_config, tungstenite::Message,
};

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;
const FAILED: &str = "gateway/tunnel-unreachable";
const INVALID: &str = "gateway/tunnel-protocol";

fn frame(kind: &str, payload: Value) -> Message {
    Message::text(json!({"v":1,"id":uuid::Uuid::new_v4().to_string(),"type":kind,"timestamp":now_ms(),"payload":payload}).to_string())
}

async fn next(socket: &mut Socket) -> Result<Value> {
    loop {
        let message = socket.next().await.ok_or_else(|| anyhow!(FAILED))??;
        match message {
            Message::Ping(_) | Message::Pong(_) => continue,
            Message::Text(text) => {
                let msg: Value = serde_json::from_str(&text)?;
                ensure!(msg["v"] == 1, INVALID);
                if msg["type"] == "ping" {
                    socket
                        .send(frame("pong", json!({"nonce":msg["payload"]["nonce"]})))
                        .await?;
                    continue;
                }
                if msg["type"] == "error" {
                    bail!(FAILED);
                }
                return Ok(msg);
            }
            _ => bail!(FAILED),
        }
    }
}

async fn dial(server: &str, id: &str, access: &str, host: &str) -> Result<(Socket, String)> {
    let url = format!("{}/ws/v1/connect", server.replacen("http", "ws", 1));
    let (mut socket, _) = connect_async_with_config(url, Some(tunnel::config()), true).await?;
    socket
        .send(frame(
            "hello",
            json!({"role":"client","deviceId":id,"accessToken":access,
        "protocols":[1],"capabilities":["transport.relay"],"clientVersion":device::VERSION}),
        ))
        .await?;
    let ack = next(&mut socket).await?;
    ensure!(
        ack["type"] == "hello.ack" && ack["payload"]["protocol"] == 1,
        INVALID
    );
    socket
        .send(frame(
            "connect.request",
            json!({"hostDeviceId":host,"preferredTransports":["relay"]}),
        ))
        .await?;
    let incoming = next(&mut socket).await?;
    ensure!(incoming["type"] == "connect.accepted", FAILED);
    let link = incoming["payload"]["connectionId"]
        .as_str()
        .filter(|v| !v.is_empty() && v.len() <= 128 && !v.contains('\0'))
        .ok_or_else(|| anyhow!(INVALID))?;
    Ok((socket, link.to_owned()))
}

async fn forward(
    mut socket: Socket,
    stream: DuplexStream,
    id: String,
    host: String,
    link: String,
) -> Result<()> {
    let (mut read, mut write) = tokio::io::split(stream);
    let (tx, mut rx) = tokio::sync::mpsc::channel(8);
    // Never cancel a partial u16-framed read when a heartbeat arrives.
    let outbound = async {
        let mut count = 0u64;
        loop {
            let data = URL_SAFE_NO_PAD.encode(read_frame(&mut read).await?);
            let message = if count == 0 {
                frame(
                    "secure.handshake",
                    json!({"connectionId":link,"targetDeviceId":host,"step":1,"data":data}),
                )
            } else {
                frame(
                    "relay",
                    json!({"connectionId":link,"targetDeviceId":host,"counter":count-1,"ciphertext":data}),
                )
            };
            tx.send(message).await?;
            count += 1;
        }
    };
    let inbound = async {
        let mut count = 0u64;
        loop {
            tokio::select! {
                Some(message) = rx.recv() => socket.send(message).await?,
                incoming = next(&mut socket) => {
                    let msg = incoming?;
                    let payload = &msg["payload"];
                    ensure!(payload["connectionId"] == link && payload["targetDeviceId"] == id, INVALID);
                    let encoded = if count == 0 {
                        ensure!(msg["type"] == "secure.handshake" && payload["step"] == 2, INVALID);
                        &payload["data"]
                    } else {
                        ensure!(msg["type"] == "relay" && payload["counter"] == count - 1, INVALID);
                        &payload["ciphertext"]
                    };
                    let data = URL_SAFE_NO_PAD.decode(encoded.as_str().ok_or_else(|| anyhow!(INVALID))?)?;
                    write_frame(&mut write, &data).await?;
                    count += 1;
                }
            }
        }
    };
    tokio::select! { result = inbound => result, result = outbound => result }
}

impl DshNshService {
    pub(in crate::service) async fn connect_account(
        &self,
        params: &Value,
        expected_key: Option<&str>,
    ) -> Result<Value> {
        let _guard = self.lifecycle.lock().await;
        self.connect_account_locked(params, expected_key, None)
            .await
    }

    pub(in crate::service) async fn connect_account_locked(
        &self,
        params: &Value,
        expected_key: Option<&str>,
        ticket: Option<&str>,
    ) -> Result<Value> {
        let host = params["deviceId"]
            .as_str()
            .filter(|id| device::valid_id(id))
            .ok_or_else(|| anyhow!(INVALID))?;
        let (server, id, key, access, membership) = {
            let state = self.remote_account.ready().await;
            let device = state
                .device
                .as_ref()
                .ok_or_else(|| anyhow!("gateway/account-required"))?;
            let row = state
                .hosts
                .iter()
                .find(|row| row["deviceId"] == host)
                .ok_or_else(|| anyhow!("gateway/account-required"))?;
            ensure!(
                params["membershipId"] == row["membershipId"] || expected_key.is_some(),
                INVALID
            );
            (
                state.server().to_owned(),
                device.id.clone(),
                device.key.clone(),
                device.access().to_owned(),
                row["membershipId"].clone(),
            )
        };
        let api = Api::new(server.clone()).map_err(|_| anyhow!(FAILED))?;
        let info = api
            .descriptor(&access, host, &membership)
            .await
            .map_err(|_| anyhow!(FAILED))?;
        ensure!(
            api.online(&access, host, &info)
                .await
                .map_err(|_| anyhow!(FAILED))?,
            FAILED
        );
        // Older NSH hosts carry the gateway directly. Other hosts negotiate
        // the Link plugin stream inside the authenticated DSH Remote channel.
        let direct = info["clientVersion"]
            .as_str()
            .is_some_and(|v| v.contains("+dsh-nsh."));
        let host_key = info["identityKey"]
            .as_str()
            .ok_or_else(|| anyhow!(INVALID))?;
        ensure!(
            expected_key.is_none_or(|pinned| pinned == host_key),
            "gateway/identity-changed"
        );
        let computer_id = format!("remote-{host}");
        if let Some(existing) = self
            .state
            .lock()
            .unwrap()
            .paired_computers
            .iter()
            .find(|c| c.id == computer_id)
        {
            ensure!(existing.public_key == host_key, "gateway/identity-changed");
        }
        let gateway = api
            .gateway(&access, host)
            .await
            .map_err(|_| anyhow!(FAILED))?;
        let (mut socket, link) =
            timeout(Duration::from_secs(15), dial(&gateway, &id, &access, host))
                .await
                .map_err(|_| anyhow!("gateway/timeout"))?
                .map_err(|_| anyhow!(FAILED))?;
        if !direct {
            socket
                .send(frame(
                    "transport.selected",
                    json!({
                        "connectionId":link, "targetDeviceId":host, "transport":"relay"
                    }),
                ))
                .await?;
        }
        let (stream, bridge) = tokio::io::duplex(64 * 1024);
        let prologue = format!("dsh-nsh-remote/1:{link}");
        let remote_prologue =
            format!("DSH-REMOTE\0v=1\0connection={link}\0host={host}\0client={id}");
        let client_id = id.clone();
        let target = host.to_owned();
        let relay = tokio::spawn(async move {
            let _ = forward(socket, bridge, client_id, target, link).await;
        });
        let (stream, gateway_key, plugin) = if direct {
            (stream, host_key.to_owned(), None)
        } else {
            let (stream, gateway_key, task) = timeout(
                Duration::from_secs(20),
                plugin_stream::open(stream, &key, host_key, host, remote_prologue.as_bytes()),
            )
            .await
            .map_err(|_| anyhow!("gateway/timeout"))??;
            (stream, gateway_key, Some(task))
        };
        let (session, mut tasks) = GatewayClientSession::handshake(
            Box::new(stream),
            &key,
            &gateway_key,
            params["deviceName"].as_str().unwrap_or("DSH NSH"),
            std::env::consts::OS,
            None,
            if direct {
                prologue.as_bytes()
            } else {
                PROLOGUE
            },
        )
        .await?;
        tasks.extend(plugin);
        let relay_handle = relay.abort_handle();
        tasks.push(relay);
        let (tunnel, port) = ActiveGatewayTunnel::start(&computer_id, session, tasks).await?;
        let computer = PairedComputer {
            id: computer_id,
            public_key: host_key.to_owned(),
            name: tunnel.session.host.name.clone(),
            platform: tunnel.session.host.platform.clone(),
            addresses: vec!["DSH Remote".into()],
            relay_url: None,
            last_connected_at: now_ms(),
        };
        if self
            .remote_account
            .0
            .lock()
            .unwrap()
            .profile
            .as_ref()
            .is_none_or(|p| p.1 != id)
        {
            bail!("gateway/account-required");
        }
        let result = self.install_gateway(computer, tunnel, port, ticket).await?;
        {
            let mut state = self.remote_account.0.lock().unwrap();
            if state.profile.as_ref().is_some_and(|p| p.1 == id) {
                state.relay = Some(relay_handle);
                return Ok(result);
            }
        }
        // The directory may revoke this identity while loading inventory.
        self.disconnect_gateway_locked().await?;
        bail!("gateway/account-required")
    }
}

//! dsh-go-relay/1 negotiates a byte stream. Only the gateway handshake authenticates the peer.
use super::{decode_key_32, tunnel};
use crate::remote::gateway::valid_relay;
use anyhow::{Result, anyhow, bail, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{Error, Message},
};
use url::Url;

pub(super) async fn connect(
    url: &str,
    host_key: &str,
    token: Option<&str>,
) -> Result<Box<dyn tunnel::Transport>> {
    ensure!(valid_relay(url), "gateway/bad-link");
    let mut base = Url::parse(url)?;
    let scheme = match base.scheme() {
        "https" | "wss" => "wss",
        _ => "ws",
    };
    base.set_scheme(scheme)
        .map_err(|_| anyhow!("gateway/bad-link"))?;
    let target = URL_SAFE_NO_PAD.encode(Sha256::digest(decode_key_32(host_key)?));
    let endpoint = format!(
        "{}/v1/dial?id={target}",
        base.as_str().trim_end_matches('/')
    );
    let mut request = json!({"type":"dial", "v":1, "target":target});
    if let Some(token) = token {
        request["auth"] = Value::String(token.to_owned());
    }
    tokio::time::timeout(Duration::from_secs(15), dial(endpoint, request))
        .await
        .map_err(|_| anyhow!("gateway/timeout"))?
}

async fn dial(endpoint: String, request: Value) -> Result<Box<dyn tunnel::Transport>> {
    let (mut socket, _) = connect_async_with_config(endpoint, Some(tunnel::config()), true)
        .await
        .map_err(|err| match err {
            Error::Http(response) if matches!(response.status().as_u16(), 401 | 403) => {
                anyhow!("gateway/relay-auth")
            }
            _ => anyhow!("gateway/unreachable"),
        })?;
    socket
        .send(Message::text(request.to_string()))
        .await
        .map_err(|_| anyhow!("gateway/unreachable"))?;
    while let Some(Ok(message)) = socket.next().await {
        match message {
            Message::Ping(_) | Message::Pong(_) => continue,
            Message::Close(frame) => match frame.map(|frame| u16::from(frame.code)) {
                Some(4001) => bail!("gateway/relay-auth"),
                Some(4029) => bail!("gateway/busy"),
                _ => break,
            },
            Message::Text(text) => {
                let reply: Value =
                    serde_json::from_str(&text).map_err(|_| anyhow!("gateway/relay-error"))?;
                match reply["type"].as_str() {
                    Some("ready") => return Ok(tunnel::websocket_transport(socket)),
                    // Never forward a relay's message or let it spoof an authenticated refusal.
                    Some("error") => match reply["code"].as_str() {
                        Some("unauthorized" | "relay-auth") => bail!("gateway/relay-auth"),
                        Some("busy" | "rate-limit") => bail!("gateway/busy"),
                        Some("host-offline" | "offline" | "unreachable" | "timeout" | "")
                        | None => break,
                        _ => bail!("gateway/relay-error"),
                    },
                    _ => bail!("gateway/relay-error"),
                }
            }
            _ => bail!("gateway/relay-error"),
        }
    }
    bail!("gateway/unreachable")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote::gateway_client::parse_pair_link;
    use tokio::net::TcpListener;
    use tokio_tungstenite::{accept_hdr_async, tungstenite::handshake::server::Request};

    #[tokio::test]
    async fn relay_only_link_keeps_auth_out_of_the_url_and_refusals_untrusted() -> Result<()> {
        let socket = TcpListener::bind("127.0.0.1:0").await?;
        let key = URL_SAFE_NO_PAD.encode([7; 32]);
        let url = format!("http://{}/base", socket.local_addr()?);
        let link = parse_pair_link(&format!("dnsh://pair?v=1&k={key}&s=AA&r={url}"))?;
        assert!(link.addresses.is_empty());
        let server = tokio::spawn(async move {
            for code in ["unauthorized", "expired"] {
                let target = URL_SAFE_NO_PAD.encode(Sha256::digest([7; 32]));
                let mut peer =
                    accept_hdr_async(socket.accept().await?.0, |request: &Request, response| {
                        assert_eq!(
                            request.uri().to_string(),
                            format!("/base/v1/dial?id={target}")
                        );
                        Ok(response)
                    })
                    .await?;
                let message = peer.next().await.unwrap()?;
                let request: Value = serde_json::from_str(message.to_text()?)?;
                assert_eq!(
                    request,
                    json!({"type":"dial", "v":1, "target":target, "auth":"test"})
                );
                let error = json!({"type":"error", "code":code, "message":"private"});
                peer.send(Message::text(error.to_string())).await?;
            }
            Ok::<_, anyhow::Error>(())
        });
        for expected in ["gateway/relay-auth", "gateway/relay-error"] {
            let result = connect(link.relay.as_ref().unwrap(), &link.key, Some("test")).await;
            assert_eq!(result.err().unwrap().to_string(), expected);
        }
        server.await?
    }
}

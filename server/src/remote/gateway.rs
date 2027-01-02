//! dsh-go's gateway lives in its agent host, not the DSH runtime or the NSH HTTP server.
//! This layer only projects the host's state. Pairing, expiry, trust and relay credentials
//! remain owned by the agent host.

use crate::types::now_ms;
use anyhow::{Result, anyhow, bail, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use qrcode::{Color, EcLevel, QrCode};
use serde::Deserialize;
use serde_json::{Value, json};
use std::net::Ipv4Addr;
use url::{Host, Url};

fn private_v4(ip: Ipv4Addr) -> bool {
    let [first, second, ..] = ip.octets();
    ip.is_private() || ip.is_loopback() || (first == 100 && (64..=127).contains(&second))
}

// Match normalizeRelayUrl in agent-host/lib/gateway/relay.js. Never put a relay
// credential in the URI: it belongs only in the separate token field of a POST.
pub(super) fn valid_relay(text: &str) -> bool {
    let Ok(url) = Url::parse(text) else {
        return false;
    };
    if text.chars().any(char::is_control)
        || text.contains('\\')
        || text.split_once("://").is_none_or(|(_, rest)| {
            rest.split(['/', '?', '#'])
                .next()
                .is_none_or(|authority| authority.is_empty() || authority.contains('@'))
        })
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.port() == Some(0)
    {
        return false;
    }
    let Some(host) = url.host() else { return false };
    match url.scheme() {
        "https" | "wss" => true,
        "http" | "ws" => match host {
            Host::Domain(name) => {
                name == "localhost" || (name.ends_with(".local") && !name.starts_with('.'))
            }
            Host::Ipv4(ip) => private_v4(ip),
            Host::Ipv6(ip) => {
                ip.is_loopback()
                    || ip.is_unique_local()
                    || ip.is_unicast_link_local()
                    || ip.to_ipv4_mapped().is_some_and(private_v4)
            }
        },
        _ => false,
    }
}

pub(super) fn valid_address(value: &str) -> bool {
    let Some((host, port)) = value.trim().rsplit_once(':') else {
        return false;
    };
    if port.len() > 5
        || !port.bytes().all(|ch| ch.is_ascii_digit())
        || !port.parse::<u16>().is_ok_and(|value| value != 0)
    {
        return false;
    }
    if let Some(inner) = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
    {
        !inner.is_empty() && !inner.contains(']')
    } else {
        !host.is_empty() && !host.contains([':', '[', ']', '/', '@', '\\'])
    }
}

pub(crate) const IROH_ALPN: &[u8] = b"dsh-nsh/gateway/1";

/// A custom tunnel carries the gateway byte stream over user-managed WSS or TCP.
/// No bearer credentials, query strings, redirects, mixed routes or plaintext WebSocket URLs.
pub(crate) fn custom_tunnel_url(text: &str) -> Result<String> {
    const INVALID: &str = "gateway/tunnel-address";
    ensure!(
        text.len() <= 512
            && !text.contains(['?', '#', '\\'])
            && !text.chars().any(|c| c.is_whitespace() || c.is_control()),
        INVALID
    );
    let (_, rest) = text.split_once("://").ok_or_else(|| anyhow!(INVALID))?;
    let authority = rest.split('/').next().unwrap_or_default();
    ensure!(
        !authority.is_empty() && !authority.contains(['@', '%', ',']) && !authority.ends_with(':'),
        INVALID
    );
    let mut url = Url::parse(text).map_err(|_| anyhow!(INVALID))?;
    ensure!(url.has_host() && url.port() != Some(0), INVALID);
    match url.scheme() {
        "tcp" => ensure!(url.port().is_some() && rest == authority, INVALID),
        "https" => url.set_scheme("wss").map_err(|_| anyhow!(INVALID))?,
        "wss" => (),
        _ => bail!(INVALID),
    }
    Ok(url.into())
}

/// A tunnel endpoint in a pairing link: WSS, TCP, or an iroh 32-byte public EndpointId.
pub(crate) fn tunnel_url(text: &str) -> Result<String> {
    const INVALID: &str = "gateway/tunnel-address";
    ensure!(
        text.len() <= 512
            && !text.contains(['?', '#', '\\'])
            && !text.chars().any(|c| c.is_whitespace() || c.is_control()),
        INVALID
    );
    if let Some(rest) = text.strip_prefix("iroh://") {
        ensure!(
            rest.len() == 64 && rest.bytes().all(|b| b.is_ascii_hexdigit()),
            INVALID
        );
        return Ok(format!("iroh://{}", rest.to_ascii_lowercase()));
    }
    custom_tunnel_url(text)
}

// An address hint only seeds iroh's discovery. Endpoint authentication still
// uses the endpoint ID and the independent Noise host key from the link.
pub(crate) fn iroh_hints(value: &str) -> Result<Vec<iroh::TransportAddr>> {
    const INVALID: &str = "gateway/tunnel-address";
    let mut hints = Vec::new();
    for item in value.split(',') {
        ensure!(hints.len() < 5, INVALID);
        let hint = if let Ok(socket) = item.parse::<std::net::SocketAddrV4>() {
            ensure!(socket.ip().is_private() && socket.port() != 0, INVALID);
            iroh::TransportAddr::Ip(socket.into())
        } else {
            let relay = iroh::defaults::prod::default_relay_map()
                .urls::<Vec<_>>()
                .into_iter()
                .find(|relay| relay.host_str() == Some(item))
                .ok_or_else(|| anyhow!(INVALID))?;
            iroh::TransportAddr::Relay(relay)
        };
        ensure!(!hints.contains(&hint), INVALID);
        hints.push(hint);
    }
    Ok(hints)
}

// GatewayPairLink.tryParse (dsh_remote). Reject duplicate fields so a scanner
// and the host cannot select different keys or relay destinations.
pub(super) fn valid_link(link: &str) -> bool {
    let Ok(uri) = Url::parse(link) else {
        return false;
    };
    if uri.scheme() != "dnsh"
        || !uri
            .host_str()
            .is_some_and(|h| h.eq_ignore_ascii_case("pair"))
        || !uri.username().is_empty()
        || uri.password().is_some()
        || uri.port().is_some()
        || !matches!(uri.path(), "" | "/")
        || uri.fragment().is_some()
        || link.chars().any(char::is_control)
    {
        return false;
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut route = false;
    let mut is_iroh = false;
    for (field, text) in uri.query_pairs() {
        if !seen.insert(field.clone()) {
            return false;
        }
        match field.as_ref() {
            "v" if text == "1" => (),
            "k" if URL_SAFE_NO_PAD
                .decode(text.as_bytes())
                .is_ok_and(|key| key.len() == 32) =>
            {
                ()
            }
            "s" if !text.is_empty() && URL_SAFE_NO_PAD.decode(text.as_bytes()).is_ok() => (),
            "n" => (),
            "a" => route |= text.split(',').any(valid_address),
            "r" if valid_relay(&text) => route = true,
            "t" if tunnel_url(&text).is_ok_and(|url| url == text) => {
                is_iroh = text.starts_with("iroh://");
                route = true;
            }
            "i" if iroh_hints(&text).is_ok() => (),
            _ => return false,
        }
    }
    route
        && (is_iroh || !seen.contains("i"))
        && seen.contains("v")
        && seen.contains("k")
        && seen.contains("s")
        && !(seen.contains("t") && (seen.contains("r") || seen.contains("a")))
}

fn required<'a>(params: &'a Value, field: &str) -> Result<&'a str> {
    params[field]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("gateway/bad-request: missing {field}"))
}

/// Only project known fields; callers cannot override `action` or the host address.
pub(crate) fn command(action: &str, params: &Value) -> Result<Option<Value>> {
    let body = match action {
        "remote/gatewayStatus" => return Ok(None),
        "remote/gatewayPair" if params["renew"] == true => json!({"action":"pair", "renew":true}),
        "remote/gatewayPair" => json!({"action":"pair"}),
        "remote/gatewayCancel" => json!({"action":"cancel"}),
        "remote/gatewayForget" => json!({"action":"remove", "id":required(params, "id")?}),
        "remote/gatewayRename" => json!({"action":"rename", "name":required(params, "name")?}),
        "remote/gatewayJoin" => {
            let link = required(params, "link")?;
            ensure!(
                valid_link(link),
                "gateway/bad-link: invalid dnsh pairing link"
            );
            if let Ok(uri) = Url::parse(link)
                && uri
                    .query_pairs()
                    .any(|(k, v)| k == "t" && v.starts_with("iroh://"))
            {
                bail!("gateway/iroh-mobile-only: iroh links are only for phone pairing");
            }
            let mut body = json!({"action":"join", "link":link});
            if let Some(token) = params.get("relayToken").filter(|v| !v.is_null()) {
                ensure!(
                    token.is_string(),
                    "gateway/bad-request: invalid relay token"
                );
                body["relayToken"] = token.clone();
            }
            body
        }
        "remote/gatewayRelay" => {
            let mut body = json!({"action":"relay"});
            // JSON null clears a field; absent keys keep their server-side values.
            for key in ["enabled", "url", "token"] {
                let Some(value) = params.get(key) else {
                    continue;
                };
                let valid = match key {
                    "enabled" => value.is_boolean(),
                    "url" => {
                        value.is_null()
                            || value
                                .as_str()
                                .is_some_and(|s| s.is_empty() || valid_relay(s))
                    }
                    _ => value.is_null() || value.is_string(),
                };
                ensure!(valid, "gateway/bad-request: invalid relay {key}");
                body[key] = value.clone();
            }
            body
        }
        _ => bail!("gateway/bad-request: unknown action"),
    };
    // The agent host's readJson rejects larger bodies as empty requests.
    ensure!(
        serde_json::to_vec(&body)?.len() <= 4096,
        "gateway/bad-request: payload too large"
    );
    Ok(Some(body))
}

#[derive(Deserialize)]
struct Pairing {
    link: String,
    expires: u64,
}

impl Pairing {
    fn view(self) -> Result<Value> {
        if self.expires <= now_ms() {
            return Ok(Value::Null);
        }
        ensure!(
            valid_link(&self.link),
            "gateway/bad-link: unexpected host pairing link"
        );
        // Do not rebuild this URL. The copy target and QR payload must match byte for byte.
        let qr = QrCode::with_error_correction_level(self.link.as_bytes(), EcLevel::M)
            .map_err(|_| anyhow!("gateway/qr: cannot encode pairing link"))?;
        let rows: Vec<String> = qr
            .to_colors()
            .chunks(qr.width())
            .map(|row| {
                row.iter()
                    .map(|cell| if *cell == Color::Dark { '1' } else { '0' })
                    .collect()
            })
            .collect();
        Ok(json!({"link":self.link, "expires":self.expires, "qrRows":rows}))
    }
}

pub(crate) fn tunnel_pairing(pairing: &Value, endpoint: &str) -> Result<Value> {
    let Some(link) = pairing["link"].as_str() else {
        return Ok(Value::Null);
    };
    let mut url = Url::parse(link)?;
    let fields: Vec<_> = url
        .query_pairs()
        .filter(|(key, _)| matches!(key.as_ref(), "v" | "k" | "s" | "n"))
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    let (endpoint, hints) = endpoint.split_once("?via=").unwrap_or((endpoint, ""));
    url.query_pairs_mut()
        .clear()
        .extend_pairs(fields)
        .append_pair("t", endpoint);
    if !hints.is_empty() {
        url.query_pairs_mut().append_pair("i", hints);
    }
    Pairing {
        link: url.into(),
        expires: pairing["expires"].as_u64().unwrap_or_default(),
    }
    .view()
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Device {
    id: String,
    name: String,
    platform: String,
    kind: String,
    online: bool,
    session_access: bool,
    path: Option<String>,
    last_seen: Option<u64>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Relay {
    enabled: bool,
    url: Option<String>,
    has_token: bool,
    status: String,
    error: Option<String>,
}

#[derive(Deserialize)]
struct State {
    id: String,
    name: String,
    listening: bool,
    port: Option<u16>,
    #[serde(default)]
    addresses: Vec<String>,
    firewall: Option<String>,
    pairing: Option<Pairing>,
    relay: Option<Relay>,
    #[serde(default)]
    devices: Vec<Device>,
}

pub(crate) fn state(reply: Value) -> Result<Value> {
    let state: State = serde_json::from_value(reply)
        .map_err(|_| anyhow!("gateway/protocol: invalid host state"))?;
    ensure!(!state.id.is_empty(), "gateway/protocol: missing host id");
    let pairing = state.pairing.map(Pairing::view).transpose()?;
    let relay = state.relay.map(|relay| {
        let status = match relay.status.as_str() {
            "connecting" | "connected" | "error" => relay.status.as_str(),
            _ => "off",
        };
        // A relay may return arbitrary text (including credentials) as an
        // error message. Keep its known status codes, not the raw message.
        let error = relay.error.as_deref().map(|code| match code {
            "unauthorized" | "relay-auth" | "auth-failed" | "replaced" | "host-offline"
            | "backpressure" | "disconnected" | "protocol-error" | "timeout" | "busy"
            | "unreachable" | "rate-limit" | "bad-request" | "bad-relay" => code,
            _ => "relay-error",
        });
        json!({"enabled":relay.enabled, "url":relay.url.filter(|s| valid_relay(s)),
            "hasToken":relay.has_token, "status":status, "error":error})
    });
    let devices: Vec<Value> = state
        .devices
        .into_iter()
        .map(|device| {
            let path = device
                .path
                .filter(|p| matches!(p.as_str(), "lan" | "p2p" | "relay" | "tunnel"));
            json!({"id":device.id, "name":device.name, "platform":device.platform,
            "computer":device.kind == "computer", "online":device.online, "sessionAccess":device.session_access,
            "path":path, "lastSeen":device.last_seen})
        })
        .collect();
    Ok(
        json!({"id":state.id, "name":state.name, "listening":state.listening, "port":state.port,
        "addresses":state.addresses, "firewall":state.firewall, "pairing":pairing,
        "relay":relay, "devices":devices}),
    )
}

#[cfg(test)]
mod tests;

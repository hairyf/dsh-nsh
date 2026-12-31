// DSH Remote contributors (MIT): adapted from dsh_remote's RemoteServerApi.
use super::{ApiResult, INVALID};
use reqwest::{Client, Method, redirect::Policy};
use serde_json::{Value, json};
use std::{collections::HashSet, time::Duration};
use url::{Host, Url};

pub(super) const DEFAULT_SERVER: &str = "https://dsh.r2049.cn";
const HOST_ROUTE: &str = "/api/v1/routing/host";

fn private(host: Host<&str>) -> bool {
    match host {
        Host::Domain(name) => {
            name == "localhost"
                || [".localhost", ".local", ".test"]
                    .iter()
                    .any(|s| name.ends_with(s))
        }
        Host::Ipv4(ip) => {
            ip.is_loopback()
                || ip.is_private()
                || ip.is_link_local()
                || matches!(ip.octets(), [100, 64..=127, _, _])
        }
        Host::Ipv6(ip) => ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local(),
    }
}

pub(super) fn origin(raw: &str) -> ApiResult<String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(DEFAULT_SERVER.into());
    }
    let bare = raw.trim_end_matches('/');
    let input = if bare.contains("://") {
        bare.to_owned()
    } else {
        format!("https://{bare}")
    };
    let authority = input.split_once("://").ok_or("INVALID_SERVER")?.1;
    if authority.is_empty()
        || authority.contains(['/', '\\', '@', '#', '?'])
        || authority.contains(char::is_whitespace)
    {
        return Err("INVALID_SERVER");
    }
    let url = Url::parse(&input).map_err(|_| "INVALID_SERVER")?;
    let host = url.host().ok_or("INVALID_SERVER")?;
    if url.scheme() != "https" && !(url.scheme() == "http" && private(host)) {
        return Err("INVALID_SERVER");
    }
    Ok(url.origin().ascii_serialization())
}

// Never send an arbitrary server's error message or a reqwest URL to the UI.
fn response_error(status: u16, body: &Value) -> &'static str {
    if status == 429 {
        return "RATE_LIMITED";
    }
    if status >= 500 {
        return "CONNECTION_FAILED";
    }
    match body["error"]["code"].as_str().or(body["code"].as_str()) {
        Some("HOST_OFFLINE" | "DEVICE_OFFLINE") => "HOST_OFFLINE",
        Some("DEVICE_NOT_FOUND") => "DEVICE_NOT_FOUND",
        Some("MEMBERSHIP_REQUIRED" | "DEVICE_SCOPE_REQUIRED" | "DEVICE_OWNERSHIP_REQUIRED") => {
            "PEER_UNAVAILABLE"
        }
        Some("DEVICE_REVOKED") => "DEVICE_REVOKED",
        Some("PEER_IDENTITY_MISMATCH") => "PEER_IDENTITY_MISMATCH",
        Some("TOKEN_EXPIRED" | "AUTH_INVALID" | "AUTH_REQUIRED" | "ACCOUNT_AUTH_REQUIRED") => {
            "AUTH_INVALID"
        }
        Some("RATE_LIMITED") => "RATE_LIMITED",
        _ if status == 401 || status == 403 => "AUTH_INVALID",
        _ if status == 404 => "NOT_FOUND",
        _ => "REQUEST_FAILED",
    }
}

pub(super) struct Api {
    origin: String,
    client: Client,
}

#[derive(Clone)]
pub(super) struct Provider {
    pub id: String,
    pub name: String,
    path: String,
}

fn auth_path(path: &str) -> bool {
    path.starts_with("/api/v1/auth/")
        && !path.contains(['#', '\\'])
        && !path.chars().any(|c| c.is_control() || c.is_whitespace())
        && !path
            .split('?')
            .next()
            .unwrap_or_default()
            .split('/')
            .any(|part| part == "." || part == ".." || part.contains('%'))
}

pub(super) struct BrowserLogin {
    pub url: String,
    pub poll: String,
    pub expires: u64,
}

impl Api {
    // A publishing host requests its own route with its host credential.
    // Only a client can resolve a peer's route through its membership.
    pub async fn host_gateway(&self, access: &str) -> ApiResult<String> {
        self.route(access, HOST_ROUTE).await
    }

    pub async fn gateway(&self, access: &str, host: &str) -> ApiResult<String> {
        self.route(access, &format!("/api/v1/routing/hosts/{host}"))
            .await
    }

    // Only the authenticated endpoint pair can redirect device credentials.
    async fn route(&self, access: &str, path: &str) -> ApiResult<String> {
        let route = match self.request(Method::GET, path, Some(access), None).await {
            Err("NOT_FOUND") => return Ok(self.origin.clone()),
            result => result?,
        };
        let standard = match route["lane"].as_str() {
            Some("standard") => true,
            Some("pro") => false,
            _ => return Err(INVALID),
        };
        if let Some(id) = route.get("gatewayId") {
            if !standard || id.as_str().is_none_or(|v| v.trim().is_empty()) {
                return Err(INVALID);
            }
        } else if standard
            && route.get("deviceWsUrl").is_none()
            && (route.get("apiBaseUrl").is_none() || route["apiBaseUrl"] == self.origin)
        {
            return Ok(self.origin.clone());
        }
        let base = route["apiBaseUrl"].as_str().ok_or(INVALID)?;
        if (base != self.origin && !base.starts_with("https://"))
            || origin(base).as_deref() != Ok(base)
            || route["deviceWsUrl"] != format!("{}/ws/v1/connect", base.replacen("http", "ws", 1))
        {
            return Err(INVALID);
        }
        Ok(base.to_owned())
    }

    pub async fn presence(&self, access: &str, host: &str) -> ApiResult<bool> {
        let data = self
            .request(
                Method::GET,
                &format!("/api/v1/devices/{host}/presence"),
                Some(access),
                None,
            )
            .await?;
        if !data["deviceId"].is_null() && data["deviceId"] != host {
            return Err(INVALID);
        }
        data["online"].as_bool().ok_or(INVALID)
    }

    pub async fn descriptor(
        &self,
        access: &str,
        host: &str,
        membership: &Value,
    ) -> ApiResult<Value> {
        let info = self
            .request(
                Method::GET,
                &format!("/api/v1/devices/{host}"),
                Some(access),
                None,
            )
            .await?;
        if info["deviceId"] != host || info["role"] != "host" || info["membershipId"] != *membership
        {
            return Err("PEER_UNAVAILABLE");
        }
        Ok(info)
    }

    pub async fn online(&self, access: &str, host: &str, info: &Value) -> ApiResult<bool> {
        match info["online"].as_bool() {
            Some(value) => Ok(value),
            None => self.presence(access, host).await,
        }
    }

    pub fn new(origin: String) -> ApiResult<Self> {
        let client = Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(Policy::none())
            .build()
            .map_err(|_| "CONNECTION_FAILED")?;
        Ok(Self { origin, client })
    }

    pub async fn request(
        &self,
        method: Method,
        path: &str,
        bearer: Option<&str>,
        body: Option<Value>,
    ) -> ApiResult<Value> {
        let url = Url::parse(&format!("{}{path}", self.origin)).map_err(|_| INVALID)?;
        if url.origin().ascii_serialization() != self.origin {
            return Err(INVALID);
        }
        let mut request = self
            .client
            .request(method, url)
            .header("Accept", "application/json")
            .header("Cache-Control", "no-store");
        if path == HOST_ROUTE {
            request = request.header("X-DSH-Shared-Gateway", "1");
        }
        if let Some(token) = bearer {
            request = request.bearer_auth(token);
        }
        if let Some(value) = body {
            request = request.json(&value);
        }
        let mut response = request.send().await.map_err(|_| "CONNECTION_FAILED")?;
        let status = response.status();
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "CONNECTION_FAILED")? {
            if bytes.len() + chunk.len() > 2 * 1024 * 1024 {
                return Err(INVALID);
            }
            bytes.extend_from_slice(&chunk);
        }
        if !status.is_success() {
            let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
            return Err(response_error(status.as_u16(), &body));
        }
        if bytes.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&bytes).map_err(|_| INVALID)
    }

    pub async fn providers(&self) -> ApiResult<Vec<Provider>> {
        let mut providers = Vec::new();
        let mut ids = HashSet::new();
        let result = self
            .request(Method::GET, "/api/v1/auth/oauth/providers", None, None)
            .await;
        if result == Err("NOT_FOUND") {
            for (id, name, path) in [
                ("github", "GitHub", "/api/v1/auth/oauth/github/status"),
                ("zhihu", "知乎", "/api/v1/auth/oauth/status"),
            ] {
                match self.request(Method::GET, path, None, None).await {
                    Ok(body) if body["configured"] == true => providers.push(Provider {
                        id: id.into(),
                        name: name.into(),
                        path: format!("/api/v1/auth/oauth/qr/start?provider={id}"),
                    }),
                    Ok(_) | Err("NOT_FOUND") => (),
                    Err(reason) => return Err(reason),
                }
            }
            return Ok(providers);
        }
        let body = result?;
        for item in body["items"].as_array().ok_or(INVALID)? {
            let id = item["id"].as_str().ok_or(INVALID)?;
            let name = item["displayName"].as_str().ok_or(INVALID)?;
            if id.len() > 128
                || !id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
                || !ids.insert(id)
                || name.trim().is_empty()
                || name.chars().count() > 128
                || !item["startUrl"].as_str().is_some_and(auth_path)
            {
                return Err(INVALID);
            }
            if item["qrStartUrl"].is_null() {
                continue;
            }
            let path = item["qrStartUrl"]
                .as_str()
                .filter(|p| auth_path(p))
                .ok_or(INVALID)?;
            providers.push(Provider {
                id: id.into(),
                name: name.into(),
                path: path.into(),
            });
        }
        providers.sort_by_key(|p| p.id != "github");
        Ok(providers)
    }

    pub async fn start(&self, provider: &Provider) -> ApiResult<BrowserLogin> {
        let body = self
            .request(Method::POST, &provider.path, None, Some(json!({})))
            .await?;
        let scan = Url::parse(body["scanUrl"].as_str().ok_or(INVALID)?).map_err(|_| INVALID)?;
        if scan.origin().ascii_serialization() != self.origin
            || !scan.username().is_empty()
            || scan.password().is_some()
            || (!body["provider"].is_null() && body["provider"] != provider.id)
        {
            return Err(INVALID);
        }
        let qr = body["qrId"]
            .as_str()
            .filter(|v| v.len() >= 20)
            .ok_or(INVALID)?;
        let seconds = body["expiresIn"]
            .as_u64()
            .filter(|v| *v > 0)
            .ok_or(INVALID)?;
        let expires = seconds
            .checked_mul(1000)
            .and_then(|ms| crate::types::now_ms().checked_add(ms))
            .ok_or(INVALID)?;
        let mut poll =
            Url::parse(&format!("{}/api/v1/auth/oauth/qr", self.origin)).map_err(|_| INVALID)?;
        poll.path_segments_mut().map_err(|_| INVALID)?.push(qr);
        Ok(BrowserLogin {
            url: scan.into(),
            poll: poll.path().into(),
            expires,
        })
    }
}

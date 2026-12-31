mod workspace_image;

use crate::runtime::is_loopback_url;
use anyhow::{Context, Result, anyhow, bail};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};
use url::Url;

#[derive(Debug, Clone)]
pub struct DshConnection {
    pub base_url: String,
    pub launch_token: String,
    pub cookie: String,
    http: reqwest::Client,
    pub(crate) gateway: Option<std::sync::Arc<GatewayTraffic>>,
}

/// A gateway multiplexes independent DSH sockets over one flow-controlled
/// channel. Let the first transcript through before starting more inventory.
#[derive(Debug)]
pub(crate) struct GatewayTraffic {
    inventory_after: tokio::time::Instant,
    background: tokio::sync::Mutex<()>,
    pub(crate) snapshots: tokio::sync::RwLock<()>,
    pub(crate) first_snapshot: tokio::sync::watch::Sender<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuxFrame {
    #[serde(rename = "type")]
    pub kind: String,
    pub stream_id: String,
    pub value: Option<Value>,
    pub error: Option<Value>,
}

#[derive(Debug)]
pub(crate) struct ActiveSession(pub Value);

impl std::fmt::Display for ActiveSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("workspace/session-active")
    }
}

impl std::error::Error for ActiveSession {}

pub fn parse_cookie_header(header_value: &str) -> Option<String> {
    let pair = header_value.split(';').next()?.trim();
    let (name, val) = pair.split_once('=')?;
    if name.trim().is_empty() || val.trim().is_empty() {
        return None;
    }
    Some(format!("{}={}", name.trim(), val.trim()))
}

pub fn validate_loopback_base(base_url: &str) -> Result<Url> {
    let url = Url::parse(base_url).with_context(|| format!("invalid URL: {base_url}"))?;
    if !is_loopback_url(&url) {
        bail!("refusing non-loopback DSH host: {base_url}");
    }
    Ok(url)
}

pub fn mux_ws_url(base_url: &str) -> Result<String> {
    let mut url = validate_loopback_base(base_url)?;
    let ws_scheme = match url.scheme() {
        "http" => "ws",
        "https" => "wss",
        other => bail!("unsupported scheme for mux: {other}"),
    };
    url.set_scheme(ws_scheme)
        .map_err(|_| anyhow!("failed to switch URL scheme to {ws_scheme}"))?;
    url.set_path("/api/remote.mux");
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.into())
}

#[derive(Debug)]
struct MissingModelCatalog;
impl std::fmt::Display for MissingModelCatalog {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("models/catalog unavailable")
    }
}
impl std::error::Error for MissingModelCatalog {}

impl DshConnection {
    pub(crate) fn same_host(&self, other: &Self) -> bool {
        match (&self.gateway, &other.gateway) {
            (Some(active), Some(started)) => std::sync::Arc::ptr_eq(active, started),
            (None, None) => self.base_url == other.base_url && self.cookie == other.cookie,
            _ => false,
        }
    }

    pub async fn connect(base_url: &str, launch_token: &str, _answer_interactions: bool) -> Result<Self> {
        let parsed = validate_loopback_base(base_url)?;
        let clean_base = parsed.as_str().trim_end_matches('/').to_owned();
        let http = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .pool_idle_timeout(Duration::from_secs(2))
            .tcp_keepalive(Duration::from_secs(30))
            .build()?;

        // DshConnection.login: the launch URL accepts only token at the root.
        let mut connect_url = parsed;
        connect_url.query_pairs_mut().append_pair("token", launch_token);

        let resp = http.get(connect_url).timeout(Duration::from_secs(10))
            .send().await.map_err(reqwest::Error::without_url)?;
        let status = resp.status();
        if !matches!(status.as_u16(),302|303) {
            bail!("DSH login failed ({status})");
        }

        let cookie = resp
            .headers()
            .get_all(reqwest::header::SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .filter_map(parse_cookie_header)
            .find(|cookie|cookie.starts_with("dsh-auth-"))
            .ok_or_else(|| anyhow!("DSH login did not return a session cookie"))?;

        Ok(Self {
            base_url: clean_base,
            launch_token: launch_token.to_owned(),
            cookie,
            http,
            gateway: None,
        })
    }

    pub async fn reconnect(&self, answer_interactions: bool) -> Result<Self> {
        let mut next =
            Self::connect(&self.base_url, &self.launch_token, answer_interactions).await?;
        next.gateway = self.gateway.clone();
        Ok(next)
    }

    pub(crate) async fn background_read(&self) -> Option<tokio::sync::MutexGuard<'_, ()>> {
        let traffic = self.gateway.as_ref()?;
        if tokio::time::Instant::now() < traffic.inventory_after {
            tokio::time::sleep_until(traffic.inventory_after).await;
        }
        let guard = traffic.background.lock().await;
        // Wait only for snapshots already loading. A new follow must never
        // wait for a slow background RPC or another follow.
        drop(traffic.snapshots.write().await);
        Some(guard)
    }

    pub(crate) fn use_gateway(&mut self) {
        // Leave room for the initial session/follow before filling a relay
        // with the optional catalog, command and plugin inventories.
        self.gateway = Some(std::sync::Arc::new(GatewayTraffic {
            inventory_after: tokio::time::Instant::now() + Duration::from_secs(3),
            background: Default::default(),
            snapshots: Default::default(),
            first_snapshot: tokio::sync::watch::channel(false).0,
        }));
    }

    pub(crate) async fn wait_for_first_snapshot(&self) {
        if let Some(traffic) = &self.gateway {
            let deadline = traffic.inventory_after + Duration::from_secs(7);
            let mut ready = traffic.first_snapshot.subscribe();
            let _ = tokio::time::timeout_at(deadline, ready.wait_for(|loaded| *loaded)).await;
        }
    }

    pub async fn rpc_call(&self, method: &str, args: Value) -> Result<Value> {
        let rpc_id = uuid::Uuid::new_v4().to_string();
        let url = format!("{}/api/{}", self.base_url, method.trim_start_matches('/'));
        let body = json!({
            "type": "client-request",
            "rpcId": rpc_id,
            "method": method,
            "payload": { "args": args }
        });

        let request = self
            .http
            .post(&url)
            .header(reqwest::header::COOKIE, &self.cookie)
            .json(&body);
        // A gateway can accept the local HTTP socket, then stop forwarding.
        // Bound the whole RPC, including a response body that never finishes.
        let request = if method.starts_with("session/") || method == "$events/result" {
            request.timeout(Duration::from_secs(60))
        } else {
            request
        };
        let resp = request.send().await?;

        let status = resp.status();
        if !status.is_success() {
            if status.as_u16() == 404 && method == "models/catalog" {
                return Err(MissingModelCatalog.into());
            }
            let text = resp.text().await.unwrap_or_default();
            bail!("DSH RPC {method} HTTP {status}: {text}");
        }

        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_owned();

        let payload: Value = if content_type.starts_with("multipart/form-data") {
            let raw = resp.bytes().await?;
            extract_multipart_metadata(&raw)?
        } else {
            resp.json().await?
        };

        let resp_id = payload
            .get("rpcId")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if resp_id != rpc_id {
            bail!("DSH RPC {method} mismatched rpcId: expected {rpc_id}, got {resp_id}");
        }

        let result = payload
            .get("result")
            .ok_or_else(|| anyhow!("DSH RPC {method} missing result field"))?;
        if result.get("ok").and_then(Value::as_bool) == Some(true) {
            Ok(result.get("value").cloned().unwrap_or(Value::Null))
        } else {
            let err_msg = result
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("unknown DSH RPC error");
            let code = result.pointer("/error/code").and_then(Value::as_str).unwrap_or("error");
            if method == "models/catalog" && code == "gateway/invocation-unavailable"
                && result.pointer("/error/details/endpoint").and_then(Value::as_str) == Some(method) {
                return Err(MissingModelCatalog.into());
            }
            if method == "workspace/archiveSession" && code == "workspace/session-active" {
                return Err(ActiveSession(result["error"]["details"].clone()).into());
            }
            bail!("DSH RPC {method} {code}: {err_msg}");
        }
    }

    pub async fn http_request(&self, method: &str, path: &str, body: Option<Value>) -> Result<Value> {
        if !path.starts_with("/api/") {
            bail!("invalid DSH HTTP path");
        }
        let response = self.send_http(method, path, body, None).await?;
        let status = response.status();
        if !status.is_success() {
            let text = response.text().await.unwrap_or_default();
            let snippet: String = text.chars().take(300).collect();
            let upper = method.trim().to_ascii_uppercase();
            let route = path.split('?').next().unwrap();
            bail!("DSH HTTP {upper} {route} {status}: {snippet}");
        }
        Self::http_body(response, false).await
    }

    pub(crate) async fn extension_http(&self, params: Value) -> Result<Value> {
        let method = params["method"].as_str().unwrap_or("GET");
        let path = params["path"].as_str().context("missing DSH HTTP path")?;
        let response = self
            .send_http(
                method,
                path,
                params.get("body").cloned(),
                Some(&params["headers"]),
            )
            .await?;
        let status = response.status().as_u16();
        let body = Self::http_body(response, true).await?;
        Ok(json!({ "status": status, "body": body }))
    }

    async fn send_http(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
        headers: Option<&Value>,
    ) -> Result<reqwest::Response> {
        // DSH extensions can also register authenticated /namespace/action routes.
        // Validate the path independently of opaque query values (e.g. a callback URL).
        let route = path.split('?').next().unwrap();
        if !route.starts_with('/')
            || route.starts_with("//")
            || !route[1..].contains('/')
            || route.contains('\\')
            || route.contains("://")
            || path.contains('#')
            || path.chars().any(char::is_control)
            || route.split('/').any(|segment| {
                matches!(
                    segment.to_ascii_lowercase().replace("%2e", ".").as_str(),
                    "." | ".."
                )
            })
        {
            bail!("invalid DSH HTTP path");
        }
        let upper = method.trim().to_ascii_uppercase();
        let req_method = match upper.as_str() {
            "GET" => reqwest::Method::GET,
            "POST" => reqwest::Method::POST,
            "PUT" => reqwest::Method::PUT,
            "PATCH" => reqwest::Method::PATCH,
            "DELETE" => reqwest::Method::DELETE,
            "HEAD" => reqwest::Method::HEAD,
            "OPTIONS" => reqwest::Method::OPTIONS,
            other => bail!("unsupported DSH HTTP method: {other}"),
        };
        let url = format!("{}{}", self.base_url, path);
        let is_get = req_method == reqwest::Method::GET;
        let mut custom = reqwest::header::HeaderMap::new();
        if let Some(fields) = headers.and_then(Value::as_object) {
            for (key, value) in fields {
                let key = match key.to_ascii_lowercase().as_str() {
                    "accept" => reqwest::header::ACCEPT,
                    "content-type" => reqwest::header::CONTENT_TYPE,
                    "accept-language" => reqwest::header::ACCEPT_LANGUAGE,
                    _ => bail!("unsupported DSH HTTP header"),
                };
                custom.insert(
                    key,
                    value.as_str().context("invalid DSH HTTP header")?.parse()?,
                );
            }
        }
        let send_once = || {
            let mut req = self
                .http
                .request(req_method.clone(), &url)
                .headers(custom.clone())
                .header(reqwest::header::COOKIE, &self.cookie)
                .timeout(Duration::from_secs(60));
            if let Some(payload) = body.as_ref() {
                if headers.is_some()
                    && let Some(text) = payload.as_str()
                {
                    req = req.body(text.to_owned());
                } else if !payload.is_null()
                    || !matches!(req_method, reqwest::Method::GET | reqwest::Method::DELETE)
                {
                    req = req.json(payload);
                }
            }
            req.send()
        };
        match send_once().await {
            Err(err) if is_get && (err.is_request() || err.is_connect()) => send_once().await,
            result => result,
        }
        .map_err(|err| err.without_url().into())
    }

    async fn http_body(resp: reqwest::Response, raw: bool) -> Result<Value> {
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_owned();
        if resp.status().is_success() {
            let ct = content_type.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
            if ct.starts_with("image/") || ct == "application/octet-stream" {
                let bytes = resp.bytes().await.map_err(reqwest::Error::without_url)?;
                let mime = if ct.starts_with("image/") { ct.as_str() } else { "image/png" };
                let b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bytes);
                return Ok(json!({ "dataUrl": format!("data:{mime};base64,{b64}") }));
            }
        }
        let text = resp.text().await.map_err(reqwest::Error::without_url)?;
        let data = if text.trim().is_empty() {
            if raw {
                Value::Null
            } else {
                json!({ "ok": true })
            }
        } else {
            serde_json::from_str(&text).unwrap_or_else(|_| {
                if raw {
                    Value::String(text)
                } else {
                    json!({ "text": text })
                }
            })
        };
        Ok(data)
    }

    pub async fn answer_waterfall(
        &self,
        client_id: &str,
        event_id: &str,
        outcome: Value,
    ) -> Result<Value> {
        self.rpc_call("$events/result", json!({
            "clientId": client_id, "eventId": event_id, "outcome": outcome
        })).await
    }

    pub async fn timeline_rpc(&self, endpoint: &str, payload: Value) -> Result<Value> {
        let rpc_id = uuid::Uuid::new_v4().to_string();
        let url = format!("{}/timeline/{}", self.base_url, endpoint.trim_start_matches('/'));
        let body = json!({
            "type": "client-request",
            "rpcId": rpc_id,
            "method": endpoint,
            "payload": payload
        });
        let resp = self
            .http
            .post(&url)
            .header(reqwest::header::COOKIE, &self.cookie)
            .json(&body)
            .send()
            .await?;
        let status = resp.status();
        if status != reqwest::StatusCode::OK {
            bail!("DSH /timeline/{endpoint} HTTP {status}");
        }
        let reply: Value = resp.json().await?;
        if reply["type"] != "server-response" || reply["rpcId"] != rpc_id {
            bail!("DSH /timeline/{endpoint}: invalid response envelope or mismatched rpcId");
        }
        let result = &reply["result"];
        match result["ok"].as_bool() {
            Some(true) => result.get("value").cloned().ok_or_else(|| anyhow!("DSH /timeline/{endpoint} missing value")),
            Some(false) => bail!("DSH /timeline/{endpoint} {}: {}", result["error"]["code"].as_str().unwrap_or("error"),
                result["error"]["message"].as_str().unwrap_or("request rejected")),
            None => bail!("DSH /timeline/{endpoint} malformed result"),
        }
    }

    pub async fn upload_file_binary(
        &self,
        session_id: &str,
        name: &str,
        media_type: Option<&str>,
        bytes: Vec<u8>,
    ) -> Result<Value> {
        let mut url = Url::parse(&format!("{}/api/session/uploadFileBinary", self.base_url))?;
        {
            let mut q = url.query_pairs_mut();
            q.append_pair("sessionId", session_id);
            q.append_pair("name", name);
            if let Some(mt) = media_type {
                q.append_pair("mediaType", mt);
            }
        }
        let resp = self
            .http
            .post(url)
            .header(reqwest::header::COOKIE, &self.cookie)
            .header(reqwest::header::CONTENT_TYPE, "application/octet-stream")
            .timeout(Duration::from_secs(60))
            .body(bytes)
            .send()
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            bail!("DSH uploadFileBinary HTTP {status}: {text}");
        }
        Ok(resp.json().await?)
    }

    pub async fn open_mux(
        &self,
    ) -> Result<(mpsc::UnboundedSender<Value>, mpsc::UnboundedReceiver<MuxFrame>)> {
        let (tx, rx, _) = self.open_mux_report(false).await?;
        Ok((tx, rx))
    }

    pub(crate) async fn open_mux_report(&self, follow: bool) -> Result<(
        mpsc::UnboundedSender<Value>, mpsc::UnboundedReceiver<MuxFrame>,
        tokio::sync::oneshot::Receiver<String>,
    )> {
        let ws_url = mux_ws_url(&self.base_url)?;
        let mut request = ws_url.into_client_request()?;
        request
            .headers_mut()
            .insert("Cookie", self.cookie.parse()?);

        // DSH can send the whole snapshot in a single frame. Match the existing
        // 64 MiB message ceiling for follow only, not unlimited frame sizes.
        let config = follow.then(|| tokio_tungstenite::tungstenite::protocol::WebSocketConfig::default()
            .max_frame_size(Some(64 * 1024 * 1024)));
        let (ws_stream, _) = tokio_tungstenite::connect_async_with_config(request, config, false)
            .await
            .map_err(|error| anyhow!("failed to connect to /api/remote.mux: {error}"))?;
        let (mut sink, mut stream) = ws_stream.split();

        let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Value>();
        let (in_tx, in_rx) = mpsc::unbounded_channel::<MuxFrame>();

        let (report, reason) = tokio::sync::oneshot::channel();
        // Dropping a follow must also stop an idle reader and release its socket.
        tokio::spawn(async move {
            let cause = loop {
                tokio::select! {
                    _ = in_tx.closed() => return,
                    frame = out_rx.recv() => {
                        let Some(frame) = frame else { return };
                        if let Err(e) = sink.send(Message::Text(frame.to_string().into())).await {
                            break format!("write: {e}");
                        }
                    }
                    msg = stream.next() => match msg {
                        Some(Ok(Message::Text(text))) => {
                            let frame = match serde_json::from_str::<MuxFrame>(&text) {
                                Ok(frame) => frame,
                                Err(e) => break format!("invalid mux frame at {}:{}", e.line(), e.column()),
                            };
                            if in_tx.send(frame).is_err() { return; }
                        }
                        Some(Ok(Message::Ping(bytes))) => {
                            if let Err(e) = sink.send(Message::Pong(bytes)).await { break format!("pong: {e}"); }
                        }
                        Some(Ok(Message::Close(Some(frame)))) => break format!("host closed ({})", u16::from(frame.code)),
                        Some(Err(e)) => break format!("read: {e}"),
                        Some(Ok(Message::Close(None))) | None => break "host closed".to_owned(),
                        _ => {}
                    }
                }
            };
            let _ = report.send(cause);
        });

        Ok((out_tx, in_rx, reason))
    }

    pub async fn list_sessions(&self) -> Result<Value> {
        self.rpc_call("session/list", json!({ "_request": {} })).await
    }

    pub async fn create_session_in(&self, workspace: Option<&str>, cwd: &str, preset: Option<&str>) -> Result<Value> {
        let mut req = serde_json::Map::new();
        if let Some(p) = preset {
            req.insert("agentPreset".to_owned(), Value::String(p.to_owned()));
        }
        if let Some(id)=workspace {
            req.insert("workspaceId".into(),json!(id));
        } else {
            req.insert("cwd".into(),json!(cwd));
        }
        self.rpc_call("session/create", json!({ "request": req })).await
    }

    pub async fn prompt_session(
        &self,
        session_id: &str,
        request_id: &str,
        text: &str,
        mode: &str,
        attachments: &[Value],
    ) -> Result<Value> {
        let mut content = vec![json!({ "type": "text", "text": text })];
        for att in attachments {
            content.push(att.clone());
        }
        self.rpc_call(
            "session/prompt",
            json!({
                "request": {
                    "requestId": request_id,
                    "sessionId": session_id,
                    "mode": mode,
                    "content": content
                }
            }),
        )
        .await
    }

    pub async fn cancel_session(&self, session_id: &str) -> Result<Value> {
        self.rpc_call("session/cancel", json!({ "request": { "sessionId": session_id } }))
            .await
    }

    pub async fn models_catalog(&self) -> Result<Value> {
        match self.rpc_call("models/catalog", json!({})).await {
            Err(e) if e.is::<MissingModelCatalog>() => self.rpc_call("session/modelCatalog",json!({})).await,
            other => other,
        }
    }

    pub async fn skills_list(&self, session_id: &str) -> Result<Value> {
        self.rpc_call("skills/list", json!({ "request": { "sessionId": session_id } }))
            .await
    }

    pub async fn commands_list(&self, session_id: &str) -> Result<Value> {
        self.rpc_call("commands/list", json!({ "agentId": session_id }))
            .await
    }

    pub async fn commands_execute(&self, session_id: &str, line: &str) -> Result<Value> {
        self.rpc_call(
            "commands/execute",
            json!({ "agentId": session_id, "line": line, "submittedAttachments": [] }),
        )
        .await
    }

}

fn extract_multipart_metadata(raw: &[u8]) -> Result<Value> {
    let text = String::from_utf8_lossy(raw);
    let marker = "name=\"metadata\"";
    let pos = text
        .find(marker)
        .ok_or_else(|| anyhow!("multipart response missing metadata part"))?;
    let after = &text[pos + marker.len()..];
    let body_start = after
        .find("\r\n\r\n")
        .map(|i| i + 4)
        .or_else(|| after.find("\n\n").map(|i| i + 2))
        .ok_or_else(|| anyhow!("malformed multipart metadata headers"))?;
    let body = &after[body_start..];
    let end = body.find("\r\n--").or_else(|| body.find("\n--")).unwrap_or(body.len());
    let json_slice = body[..end].trim();
    serde_json::from_str(json_slice).context("invalid JSON in multipart metadata")
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Json, Router,
        extract::ws::{Message as AxumWsMsg, WebSocketUpgrade},
        http::{HeaderMap, StatusCode},
        response::IntoResponse,
        routing::{get, post},
    };

    #[test]
    fn cookie_parser_keeps_only_name_and_value() {
        assert_eq!(
            parse_cookie_header("dsh-auth-abc=v2.payload.sig; HttpOnly; SameSite=Strict; Path=/"),
            Some("dsh-auth-abc=v2.payload.sig".to_owned())
        );
        assert!(parse_cookie_header("invalid").is_none());
    }

    #[test]
    fn login_rejects_non_loopback() {
        assert!(validate_loopback_base("http://127.0.0.1:3080").is_ok());
        assert!(validate_loopback_base("http://localhost:3080").is_ok());
        assert!(validate_loopback_base("https://example.com").is_err());
    }

    #[tokio::test]
    async fn extension_http_uses_the_current_dsh_session_and_keeps_plugin_responses() {
        let app = Router::new()
            .route(
                "/",
                get(|| async {
                    (
                        StatusCode::FOUND,
                        [("set-cookie", "dsh-auth-mock=local; HttpOnly; Path=/")],
                    )
                }),
            )
            .route(
                "/demo/status",
                get(|headers: HeaderMap| async move {
                    assert_eq!(headers["cookie"], "dsh-auth-mock=local");
                    Json(json!({"configured": true}))
                }),
            )
            .route(
                "/api/demo/group",
                post(|uri: axum::http::Uri, Json(body): Json<Value>| async move {
                    assert_eq!(uri.query(), Some("session=a%2Fb&to=https://example.org"));
                    assert_eq!(body, json!({"group": 0}));
                    (StatusCode::CONFLICT, Json(json!({"code": "conflict"})))
                }),
            )
            .route(
                "/api/demo/logout",
                post(|| async { StatusCode::NO_CONTENT }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let conn = DshConnection::connect(&format!("http://{addr}"), "test", false)
            .await
            .unwrap();
        let get = conn
            .extension_http(json!({"path":"/demo/status"}))
            .await
            .unwrap();
        assert_eq!(get, json!({"status":200, "body":{"configured":true}}));
        let post = conn
            .extension_http(json!({
                "method":"post", "path":"/api/demo/group?session=a%2Fb&to=https://example.org",
                "headers":{"Content-Type":"application/json"}, "body":r#"{"group":0}"#
            }))
            .await
            .unwrap();
        assert_eq!(post, json!({"status":409,"body":{"code":"conflict"}}));
        let empty = conn
            .extension_http(json!({"method":"POST","path":"/api/demo/logout"}))
            .await
            .unwrap();
        assert_eq!(empty, json!({"status":204,"body":null}));
        for path in [
            "//other/path",
            "https://other/path",
            "/api/../secret",
            "/api/%2e./secret",
            "/?token=secret",
        ] {
            assert!(conn.extension_http(json!({"path":path})).await.is_err());
        }
        for name in ["Cookie", "Host", "Authorization", "Origin"] {
            assert!(
                conn.extension_http(json!({"path":"/api/demo/group", "headers":{(name):"forged"}}))
                    .await
                    .is_err()
            );
        }
        handle.abort();
    }

    #[tokio::test]
    async fn authenticates_rpcs_and_mux_against_mock_dsh_host() {
        let app = Router::new()
            .route(
                "/",
                get(|uri:axum::http::Uri| async move {
                    assert!(uri.query().is_some_and(|q|q.starts_with("token=")&&!q.contains('&')));
                    let mut headers = HeaderMap::new();
                    headers.insert(
                        reqwest::header::SET_COOKIE,
                        "dsh-auth-test=v2.abc.sig; HttpOnly; Path=/".parse().unwrap(),
                    );
                    (StatusCode::FOUND, headers)
                }),
            )
            .route(
                "/api/session/list",
                post(|headers: HeaderMap, Json(req): Json<Value>| async move {
                    assert_eq!(
                        headers.get("cookie").and_then(|v| v.to_str().ok()),
                        Some("dsh-auth-test=v2.abc.sig")
                    );
                    assert_eq!(req["payload"]["args"], json!({"_request": {}}));
                    let rpc_id = req["rpcId"].as_str().unwrap().to_owned();
                    Json(json!({
                        "type": "server-response",
                        "rpcId": rpc_id,
                        "result": { "ok": true, "value": { "items": [{ "sessionId": "host-1" }] } }
                    }))
                }),
            )
            .route(
                "/api/workspace/archiveSession",
                post(|Json(req): Json<Value>| async move {
                    Json(json!({"rpcId":req["rpcId"],"result":{"ok":false,"error":{
                        "code":"workspace/session-active", "message":"busy",
                        "details":{"sessionId":"host-1","activity":[{"kind":"job"}]}
                    }}}))
                }),
            )
            .route(
                "/api/session/badid",
                post(|| async {
                    Json(json!({
                        "type": "server-response",
                        "rpcId": "wrong-id",
                        "result": { "ok": true, "value": {} }
                    }))
                }),
            )
            .route(
                "/api/remote.mux",
                get(|ws: WebSocketUpgrade| async move {
                    ws.on_upgrade(|mut socket| async move {
                        if let Some(Ok(AxumWsMsg::Text(msg))) = socket.recv().await {
                            let parsed: Value = serde_json::from_str(&msg).unwrap();
                            let stream_id = parsed["streamId"].as_str().unwrap();
                            let reply = json!({
                                "type": "item",
                                "streamId": stream_id,
                                "value": { "type": "ready", "clientId": "cli-1" }
                            });
                            let _ = socket.send(AxumWsMsg::Text(reply.to_string().into())).await;
                        }
                    })
                    .into_response()
                }),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let conn = DshConnection::connect(&format!("http://{addr}"), "tok-123", true)
            .await
            .unwrap();
        assert_eq!(conn.cookie, "dsh-auth-test=v2.abc.sig");

        let sessions = conn.list_sessions().await.unwrap();
        assert_eq!(sessions["items"][0]["sessionId"], "host-1");

        let busy = conn.rpc_call("workspace/archiveSession", json!({"request":{"sessionId":"host-1"}}))
            .await.unwrap_err().downcast::<ActiveSession>().unwrap();
        assert_eq!(busy.0["activity"][0]["kind"], "job");

        let bad = conn.rpc_call("session/badid", json!({})).await;
        assert!(bad.is_err());

        let (tx, mut rx) = conn.open_mux().await.unwrap();
        tx.send(json!({
            "type": "open",
            "streamId": "ev-1",
            "endpoint": "$events",
            "payload": { "args": {} }
        }))
        .unwrap();
        let frame = rx.recv().await.unwrap();
        assert_eq!(frame.stream_id, "ev-1");
        assert_eq!(frame.value.unwrap()["clientId"], "cli-1");

        handle.abort();
    }
}

use crate::channels::forward_with_fallback;
use crate::service::DshNshService;
use crate::types::ChannelProtocol;
use anyhow::Result;
use axum::{
    Json, Router,
    extract::{
        Path, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
};
use serde_json::{Value, json};
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::net::TcpListener;

pub fn build_router(service: Arc<DshNshService>) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/api/state", get(state_handler))
        .route("/api/dispatch", post(dispatch_handler))
        .route("/ws", get(ws_handler))
        .route("/gateway/{channel_id}/v1/messages", post(gw_anthropic))
        .route("/gateway/{channel_id}/v1/chat/completions", post(gw_openai_chat))
        .route("/gateway/{channel_id}/v1/responses", post(gw_openai_responses))
        .with_state(service)
}

pub async fn start_http_server(
    service: Arc<DshNshService>,
    host: &str,
    preferred_port: u16,
) -> Result<(SocketAddr, tokio::task::JoinHandle<()>)> {
    let listener = match TcpListener::bind((host, preferred_port)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind((host, 0)).await?,
    };
    let addr = listener.local_addr()?;
    service.runtime.set_server_port(addr.port());
    let router = build_router(service);
    let handle = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    Ok((addr, handle))
}

fn check_auth(headers: &HeaderMap, service: &DshNshService) -> Result<(), StatusCode> {
    if headers.contains_key("origin") {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let Some(auth) = headers.get("authorization").and_then(|v| v.to_str().ok()) else {
        return Err(StatusCode::UNAUTHORIZED);
    };
    let expected = format!("Bearer {}", service.auth_token);
    if auth != expected {
        return Err(StatusCode::UNAUTHORIZED);
    }
    Ok(())
}

async fn health_handler(State(svc): State<Arc<DshNshService>>) -> impl IntoResponse {
    Json(json!({
        "ok": true,
        "version": crate::VERSION,
        "profile": svc.runtime.profile(),
        "status": svc.runtime_status()
    }))
}

async fn state_handler(
    State(svc): State<Arc<DshNshService>>,
    headers: HeaderMap,
) -> Result<Json<Value>, StatusCode> {
    check_auth(&headers, &svc)?;
    Ok(Json(svc.bootstrap_snapshot()))
}

// The terminal's explicit paste gesture is local, never an HTTP/WS operation.
async fn dispatch_transport(svc: &DshNshService, action: &str, params: Value) -> Result<Value> {
    if [
        "runtime/environment",
        "runtime/logging",
        "runtime/proxyTest",
        "runtime/update",
        "skills/",
        "foreign/",
        "voice/",
    ]
    .iter()
    .any(|prefix| action.starts_with(prefix))
        || matches!(action, "sessions/recordFeedback" | "sessions/openArchiveDirectory" | "btw/install")
        || action == "workspaces/createProjectFolder"
        || matches!(action, "sessions/rewindAvailable" | "sessions/rewindPreview" | "sessions/rewindCommit" | "sessions/retractSteering")
        || action.starts_with("clipboard/") || matches!(action, "sessions/uploadImage" | "sessions/uploadFile" | "sessions/attachment" | "files/preview" | "files/download" | "files/openAttachment" | "files/import" | "files/manage" | "files/open" | "files/searchText")
        || action.starts_with("remote/gateway") || action.starts_with("remote/account") || action.starts_with("account/") {
        anyhow::bail!("native-ui-required");
    }
    svc.dispatch(action, params).await
}

async fn dispatch_handler(
    State(svc): State<Arc<DshNshService>>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if let Err(code) = check_auth(&headers, &svc) {
        return Err((code, Json(json!({ "ok": false, "error": "unauthorized" }))));
    }
    let action = body
        .get("action")
        .and_then(Value::as_str)
        .unwrap_or("");
    let params = body.get("params").cloned().unwrap_or_else(|| json!({}));
    match dispatch_transport(&svc, action, params).await {
        Ok(value) => Ok(Json(json!({ "ok": true, "value": value }))),
        Err(err) => Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": err.to_string() })),
        )),
    }
}

async fn ws_handler(
    State(svc): State<Arc<DshNshService>>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, StatusCode> {
    check_auth(&headers, &svc)?;
    Ok(ws.on_upgrade(move |socket| handle_ws(socket, svc)))
}

async fn handle_ws(mut socket: WebSocket, svc: Arc<DshNshService>) {
    let mut rx = svc.subscribe();
    let initial = json!({ "type": "bootstrap", "data": svc.bootstrap_snapshot() });
    if socket.send(Message::Text(initial.to_string().into())).await.is_err() {
        return;
    }

    loop {
        tokio::select! {
            ev = rx.recv() => {
                match ev {
                    Ok(event) => {
                        if let Ok(text) = serde_json::to_string(&event)
                            && socket.send(Message::Text(text.into())).await.is_err()
                        {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                }
            }
            msg = socket.recv() => {
                match msg {
                    Some(Ok(Message::Text(raw))) => {
                        if let Ok(req) = serde_json::from_str::<Value>(&raw) {
                            let id = req.get("id").cloned().unwrap_or(Value::Null);
                            let action = req.get("action").and_then(Value::as_str).unwrap_or("");
                            let params = req.get("params").cloned().unwrap_or_else(|| json!({}));
                            let resp = match dispatch_transport(&svc, action, params).await {
                                Ok(value) => json!({ "type": "response", "id": id, "ok": true, "value": value }),
                                Err(err) => json!({ "type": "response", "id": id, "ok": false, "error": err.to_string() }),
                            };
                            if socket.send(Message::Text(resp.to_string().into())).await.is_err() {
                                break;
                            }
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    _ => {}
                }
            }
        }
    }
}

async fn gw_anthropic(
    State(svc): State<Arc<DshNshService>>,
    Path(channel_id): Path<String>,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    handle_gateway(svc, &channel_id, ChannelProtocol::AnthropicMessages, body, None).await
}

async fn gw_openai_chat(
    State(svc): State<Arc<DshNshService>>,
    Path(channel_id): Path<String>,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    handle_gateway(svc, &channel_id, ChannelProtocol::OpenaiChat, body, None).await
}

async fn gw_openai_responses(
    State(svc): State<Arc<DshNshService>>,
    Path(channel_id): Path<String>,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    handle_gateway(svc, &channel_id, ChannelProtocol::OpenaiResponses, body, None).await
}

async fn handle_gateway(
    svc: Arc<DshNshService>,
    channel_id: &str,
    inbound: ChannelProtocol,
    body: Value,
    path_model: Option<&str>,
) -> (StatusCode, Json<Value>) {
    let all = svc.channels();
    let Some(channel) = all.iter().find(|c| c.id == channel_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": format!("channel `{channel_id}` not found") })),
        );
    };
    match forward_with_fallback(&inbound, channel, &all, &body, path_model).await {
        Ok(resp) => (StatusCode::OK, Json(resp)),
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": err.to_string() })),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[tokio::test]
    async fn transport_rejects_local_clipboard_and_staging_before_dispatch() {
        let dir = tempdir().unwrap();
        let svc = DshNshService::new(dir.path().into(), "nsh".into(), 0).unwrap();
        for action in [
            "runtime/environment",
            "runtime/loggingInfo",
            "runtime/loggingUpdate",
            "runtime/loggingOpen",
            "runtime/loggingExport",
            "runtime/loggingRead",
            "runtime/environmentSave",
            "runtime/environmentSource",
            "runtime/proxyTest",
            "runtime/updateCheck",
            "runtime/updateApply",
            "runtime/updateProgress",
            "runtime/updateUseBaseline",
            "voice/start",
            "account/getBalance",
            "sessions/recordFeedback",
            "sessions/rewindAvailable",
            "sessions/retractSteering",
            "sessions/rewindPreview",
            "sessions/rewindCommit",
            "foreign/import",
            "clipboard/image",
            "clipboard/paste",
            "clipboard/writeText",
            "clipboard/droppedImage",
            "sessions/uploadImage",
            "sessions/uploadFile",
            "sessions/attachment",
            "sessions/openArchiveDirectory",
            "files/preview",
            "files/download",
            "files/openAttachment",
            "workspaces/createProjectFolder",
            "files/searchText",
            "files/import",
            "files/manage",
            "files/open",
            "skills/list",
            "skills/install",
            "skills/remove",
        ] {
            let err = dispatch_transport(&svc, action, json!({})).await.unwrap_err();
            assert_eq!(err.to_string(), "native-ui-required");
        }
    }

    #[tokio::test]
    async fn enforces_bearer_auth_and_rejects_origin_header() {
        let dir = tempdir().unwrap();
        let svc = Arc::new(DshNshService::new(dir.path().to_path_buf(), "nsh".to_owned(), 0).unwrap());
        let (addr, handle) = start_http_server(Arc::clone(&svc), "127.0.0.1", 0).await.unwrap();
        let client = reqwest::Client::new();

        let health = client.get(format!("http://{addr}/health")).send().await.unwrap();
        assert_eq!(health.status(), StatusCode::OK);

        let no_auth = client.get(format!("http://{addr}/api/state")).send().await.unwrap();
        assert_eq!(no_auth.status(), StatusCode::UNAUTHORIZED);

        let with_origin = client
            .get(format!("http://{addr}/api/state"))
            .bearer_auth(&svc.auth_token)
            .header("Origin", "https://evil.example")
            .send()
            .await
            .unwrap();
        assert_eq!(with_origin.status(), StatusCode::UNAUTHORIZED);

        let valid = client
            .post(format!("http://{addr}/api/dispatch"))
            .bearer_auth(&svc.auth_token)
            .json(&json!({ "action": "settings/get", "params": {} }))
            .send()
            .await
            .unwrap();
        assert_eq!(valid.status(), StatusCode::OK);
        let body: Value = valid.json().await.unwrap();
        assert_eq!(body["ok"], true);
        assert_eq!(body["value"]["profile"], "nsh");

        handle.abort();
    }
}

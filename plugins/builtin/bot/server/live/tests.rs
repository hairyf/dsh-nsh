use super::*;
use crate::service::host_tests::{attach, service};
use axum::{
    Json, Router,
    extract::{Query, WebSocketUpgrade},
    http::HeaderMap,
    response::Response,
    routing::{get, post},
};

async fn session(headers: HeaderMap, Json(body): Json<Value>) -> Json<Value> {
    assert_eq!(headers["cookie"], "dsh-auth-test=local");
    assert_eq!(body["endpoint"], "live-realtime-session");
    let request = &body["payload"];
    assert_eq!(request["transport"], "ws");
    Json(json!({"ok":true,"value":{
        "relayPath": if request["sessionId"] == "invalid" { "https://invalid.invalid" } else { RELAY },
        "ticket":"local-only", "transport":"ws","voice":request["voice"], "provider":request["provider"],
        "instructions":"Test", "model":"models/demo", "protocol":"ga"
    }}))
}

async fn relay(
    headers: HeaderMap,
    Query(query): Query<BTreeMap<String, String>>,
    upgrade: WebSocketUpgrade,
) -> Response {
    assert_eq!(headers["cookie"], "dsh-auth-test=local");
    assert_eq!(query["ticket"], "local-only");
    upgrade.on_upgrade(|mut ws| async move {
        let value: Value =
            serde_json::from_slice(&ws.recv().await.unwrap().unwrap().into_data()).unwrap();
        let response = if value["type"] == "session.update" {
            assert_eq!(value["session"]["audio"]["input"]["format"]["rate"], 24_000);
            assert!(value["session"]["audio"]["input"]["turn_detection"].is_null());
            json!({"type":"session.updated"})
        } else {
            assert_eq!(
                value["setup"]["realtimeInputConfig"]["automaticActivityDetection"]["disabled"],
                true
            );
            json!({"setupComplete":{}})
        };
        ws.send(axum::extract::ws::Message::Text(
            response.to_string().into(),
        ))
        .await
        .unwrap();
    })
}

#[tokio::test]
async fn authorized_relay_uses_same_host_and_only_returns_after_setup() {
    let (_dir, svc) = service();
    let app = Router::new()
        .route("/api/bot", post(session))
        .route(RELAY, get(relay));
    let server = attach(&svc, app).await;
    let conn = svc.host_connection().await.unwrap();
    let mut request = Start {
        engine: Engine::OpenAi,
        session_id: "bot".to_string(),
        voice: "demo".to_string(),
        input_mode: InputMode::Ptt,
    };
    for engine in [Engine::OpenAi, Engine::Gemini] {
        request.engine = engine;
        timeout(Duration::from_secs(4), connect(&conn, &request))
            .await
            .unwrap()
            .unwrap();
    }
    request.session_id = "invalid".into();
    assert!(connect(&conn, &request).await.is_err());
    server.abort();
}

#[tokio::test]
async fn stale_stop_cannot_cancel_a_new_call_and_device_switch_aborts_it() {
    let (_dir, svc) = service();
    let open = || {
        let id = Uuid::new_v4();
        let (controls, receiver) = mpsc::channel(1);
        let task = tokio::spawn(async move {
            std::future::pending::<()>().await;
            drop(receiver);
        });
        let finished = controls.clone();
        *svc.extensions.live_call.lock().unwrap() = Some(Call {
            id,
            output: Arc::new(Mutex::new(Snapshot::new())),
            controls,
            task,
        });
        (json!({"requestId":id.to_string()}), finished)
    };
    let (first, old) = open();
    svc.dispatch_extension("voice/liveStop", first.clone())
        .await
        .unwrap();
    assert!(old.is_closed());
    let (second, current) = open();
    svc.dispatch_extension("voice/liveStop", first)
        .await
        .unwrap();
    assert!(!current.is_closed());
    assert!(
        svc.dispatch_extension("voice/livePoll", second.clone())
            .await
            .is_ok()
    );
    svc.reset_session_watches();
    timeout(Duration::from_secs(1), current.closed())
        .await
        .unwrap();
    assert!(
        svc.dispatch_extension("voice/livePoll", second)
            .await
            .is_err()
    );
}

#[test]
fn snapshot_clears_peak_and_updated_caption_only_on_read() {
    let mut data = Snapshot::new();
    data.peak = 0.5;
    data.transcript = Some("test".to_owned());
    let first = data.poll().unwrap();
    assert_eq!(first["peak"], 0.5);
    assert_eq!(first["transcript"], "test");
    let second = data.poll().unwrap();
    assert_eq!(second["peak"], 0.0);
    assert!(second.get("transcript").is_none());
}

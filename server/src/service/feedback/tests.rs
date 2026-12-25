use super::*;
use axum::{Json, Router, extract::ws::{Message, WebSocketUpgrade}, routing::{get, post}};
use tokio::time::{Duration, timeout};

fn reply() -> Value {
    json!({"type":"assistant/message","seq":1,"surfaceOp":"append","data":{"message":{
        "role":"assistant","id":"host-id","content":[{"type":"text","text":"hello"}]}}})
}

#[test]
fn only_persisted_append_messages_have_feedback_targets() {
    let mut r = TranscriptReducer::new("s");
    r.apply_stream_frame(&json!({"type":"start"}));
    r.apply_stream_frame(&json!({"type":"chunk","chunk":{"type":"text-delta","text":"hi"}}));
    assert!(r.state.items[0].feedback_message_id.is_none());
    r.apply_durable_event(&reply()).unwrap();
    assert_eq!(r.state.items.len(), 1);
    assert!(target(&r.state.items[0], "host-id"));
    assert!(!target(&r.state.items[0], &r.state.items[0].id));
    for (field, value) in [("/data/message/id", json!("")), ("/data/message/content", json!([])),
        ("/surfaceOp", json!({"op":"replace"})), ("/data/message/role", json!("user"))] {
        let mut event = reply();
        *event.pointer_mut(field).unwrap() = value;
        let mut r = TranscriptReducer::new("s");
        r.apply_durable_event(&event).unwrap();
        assert!(r.state.items[0].feedback_message_id.is_none());
    }
}

#[test]
fn feedback_requires_a_matching_business_receipt() {
    let req = json!({"messageId":"m","rating":"positive"});
    for value in [json!(null), req.clone(), json!({"messageId":"x","rating":"positive","version":"v"}),
        json!({"messageId":"m","rating":"negative","version":"v"})] {
        assert!(receipt("messageFeedback/put", &req, json!({"ok":true,"value":value})).is_err());
    }
    assert!(receipt("messageFeedback/delete", &req, json!({"ok":true,"value":{}})).is_err());
    assert!(receipt("messageFeedback/delete", &req,
        json!({"ok":false,"error":{"code":"target-not-found"}})).unwrap_err().to_string().contains("target-not-found"));
}

#[tokio::test]
async fn one_seed_per_follow_then_put_conflict_reload_and_delete() {
    let calls = Arc::new(Mutex::new(Vec::new()));
    let log = calls.clone();
    let app = Router::new()
        .route("/", get(|| async { (axum::http::StatusCode::SEE_OTHER, [("set-cookie","dsh-auth-test=local; Path=/")], "") }))
        .route("/api/remote.mux", get(|ws: WebSocketUpgrade| async move {
            ws.on_upgrade(|mut socket| async move {
                for value in [json!({"type":"ready","clientId":"test"}),
                    json!({"type":"snapshot","cursor":1,"records":[{"event":reply()}]})] {
                    let Message::Text(text) = socket.recv().await.unwrap().unwrap() else { panic!() };
                    let open: Value = serde_json::from_str(&text).unwrap();
                    let frame = json!({"type":"item","streamId":open["streamId"],"value":value});
                    socket.send(Message::Text(frame.to_string().into())).await.unwrap();
                }
                while let Some(Ok(Message::Text(_))) = socket.recv().await {}
            })
        }))
        .route("/api/{*method}", post(move |Json(req): Json<Value>| {
            let log = log.clone();
            async move {
                let mut seen = log.lock().unwrap();
                let method = req["method"].as_str().unwrap();
                let request = &req["payload"]["args"]["request"];
                let result = if method == "session/create" {
                    json!({"sessionId":"s"})
                } else {
                    seen.push(json!([method, request]));
                    match seen.len() {
                        1 => json!({"ok":true,"value":{"items":[]}}),
                        2 => json!({"ok":true,"value":{"messageId":"host-id","rating":"positive","version":"v1"}}),
                        3 => json!({"ok":false,"error":{"code":"version-conflict","current":null}}),
                        4 => json!({"ok":true,"value":{"items":[{"messageId":"host-id","rating":"negative","version":"v2"}]}}),
                        5 => json!({"ok":true,"value":{"absent":true}}),
                        _ => panic!("unexpected feedback RPC"),
                    }
                };
                Json(json!({"type":"server-response","rpcId":req["rpcId"],"result":{"ok":true,"value":result}}))
            }
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let dir = tempfile::tempdir().unwrap();
    let svc = DshNshService::new(dir.path().to_owned(), "nsh".into(), 4820).unwrap();
    *svc.connection.write().await = Some(DshConnection::connect(&url, "test", true).await.unwrap());
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let mut events = svc.subscribe();
    let _ = svc.load_session("s").await;
    timeout(Duration::from_secs(3), async {
        while !matches!(events.recv().await.unwrap(), ServerEvent::TranscriptUpdated { .. }) {}
    }).await.unwrap();
    let call = |params| svc.dispatch("sessions/feedback", params);
    assert!(call(json!({"op":"ensure","sessionId":"s","messageId":"msg-1"})).await.is_err());
    assert!(calls.lock().unwrap().is_empty());
    let seed = json!({"op":"ensure","sessionId":"s","messageId":"host-id"});
    let (a,b) = tokio::join!(call(seed.clone()), call(seed));
    assert_eq!(a.unwrap(), b.unwrap());
    let mut put = json!({"op":"put","sessionId":"s","messageId":"host-id","rating":"positive","ifVersion":null});
    assert_eq!(call(put.clone()).await.unwrap()["value"]["version"], "v1");
    put["rating"] = json!("negative");
    put["ifVersion"] = json!("v1");
    let conflict = call(put).await.unwrap();
    assert_eq!(conflict["ok"], false);
    assert_eq!(conflict["error"], "version-conflict");
    assert_eq!(svc.load_session("s").await.unwrap()["items"][0]["feedback"]["version"], "v2");
    let delete = json!({"op":"delete","sessionId":"s","messageId":"host-id","ifVersion":"v2"});
    assert_eq!(call(delete).await.unwrap(), json!({"ok":true,"value":null}));
    assert!(svc.load_session("s").await.unwrap()["items"][0]["feedback"].is_null());
    assert_eq!(json!(*calls.lock().unwrap()), json!([
        ["messageFeedback/list",{"sessionId":"s"}],
        ["messageFeedback/put",{"sessionId":"s","messageId":"host-id","rating":"positive","ifVersion":null}],
        ["messageFeedback/put",{"sessionId":"s","messageId":"host-id","rating":"negative","ifVersion":"v1"}],
        ["messageFeedback/list",{"sessionId":"s"}],
        ["messageFeedback/delete",{"sessionId":"s","messageId":"host-id","ifVersion":"v2"}]
    ]));
    handle.abort();
}

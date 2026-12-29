use super::*;
use crate::service::host_tests::{
    attach, create_route, message, response, service, snapshot_socket, with_snapshot,
};
use axum::{
    Json,
    extract::ws::{Message, WebSocketUpgrade},
    routing::{get, post},
};
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::time::Duration;

#[tokio::test]
async fn native_rewind_binds_the_loaded_user_message_and_consumes_the_preview_once() {
    let (_dir, svc) = service();
    let first = Arc::new(AtomicBool::new(true));
    let committed = Arc::new(tokio::sync::Notify::new());
    let marker = committed.clone();
    let app = create_route()
        .route("/api/nsh-rewind/health", get(|| async { Json(json!({"ok":true,"value":{"contract":1}})) }))
        .route("/api/nsh-rewind/preview", post(move |Json(body): Json<Value>| {
            let first = first.clone();
            async move {
                assert_eq!(body, json!({"sessionId":"real","seq":1}));
                if first.swap(false, Ordering::SeqCst) {
                    return Json(json!({"ok":false,"error":{"code":"session-not-found"}}));
                }
                Json(json!({"ok":true,"value":{
                    "headSeq":2,"withdraw":{"text":"hello","attachments":[]},"messageId":"u"
                }}))
            }
        }))
        .route("/api/nsh-rewind/commit", post(move |Json(body): Json<Value>| {
            let committed = committed.clone();
            async move {
                assert_eq!(body, json!({"sessionId":"real","seq":1,"headSeq":2,"mode":"conversation"}));
                committed.notify_one();
                Json(json!({"ok":true,"value":{"conversation":{"rewound":true}}}))
            }
        }))
        .route("/api/remote.mux", get(move |ws: WebSocketUpgrade| async move {
            ws.on_upgrade(move |socket| async move {
                let snapshot = json!({"type":"snapshot","cursor":2,"records":[
                    {"event":{"seq":1,"type":"user/message","data":message("u","req")}},
                    {"event":{"seq":2,"type":"assistant/message","data":{"message":{"content":"answer"}}}}
                ]});
                let (mut socket, stream) = snapshot_socket(socket, snapshot).await;
                marker.notified().await;
                let event = json!({"seq":3,"type":"user/message","sourceEventSeqs":[1,2],
                    "surfaceOp":{"op":"replace","startSeq":1,"endSeq":2},
                    "data":{"id":"cut","source":{"kind":"dsh-rewind"}}});
                socket.send(Message::Text(json!({"type":"item","streamId":stream,
                    "value":{"type":"event","event":event}}).to_string().into())).await.unwrap();
                while let Some(Ok(Message::Text(_))) = socket.recv().await {}
            })
        }));
    let handle = attach(&svc, app).await;
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let _ = svc.load_session("real").await;
    let live = svc.session_watch("real").unwrap();
    assert!(
        host::wait_for_follow(
            &live,
            tokio::time::Instant::now() + Duration::from_secs(5),
            |v| v.ready
        )
        .await
        .unwrap()
    );
    assert_eq!(
        svc.dispatch("sessions/rewindAvailable", json!({}))
            .await
            .unwrap(),
        true
    );
    let preview = |seq| {
        svc.dispatch(
            "sessions/rewindPreview",
            json!({"sessionId":"real","seq":seq}),
        )
    };
    assert!(preview(2).await.is_err());
    assert!(
        preview(1)
            .await
            .unwrap_err()
            .to_string()
            .contains("session-not-found")
    );
    let result = preview(1).await.unwrap();
    assert_eq!(result["files"]["available"], false);
    assert_eq!(result["withdraw"]["text"], "hello");
    assert!(result.get("cwd").is_none());
    let commit = |token: Value, mode: &str| {
        svc.dispatch(
            "sessions/rewindCommit",
            json!({
                "sessionId":"real","token":token,"mode":mode,"seq":2,"headSeq":99
            }),
        )
    };
    assert!(commit(result["token"].clone(), "both").await.is_err());
    let token = preview(1).await.unwrap()["token"].clone();
    assert!(
        commit(result["token"].clone(), "conversation")
            .await
            .is_err()
    );
    let outcome = commit(token.clone(), "conversation").await.unwrap();
    assert_eq!(outcome["conversation"]["rewound"], true);
    assert!(live.lock().unwrap().reducer.state.items.is_empty());
    assert!(
        commit(token, "conversation")
            .await
            .unwrap_err()
            .to_string()
            .contains("preview-expired")
    );
    handle.abort();
}

#[tokio::test]
async fn rewind_pending_removes_only_the_steering_suffix_in_host_order() {
    let (_dir, svc) = service();
    let removed = Arc::new(Mutex::new(Vec::new()));
    let log = removed.clone();
    let app = create_route().route(
        "/api/session/updateQueue",
        post(move |Json(req): Json<Value>| {
            let log = log.clone();
            async move {
                let edit = &req["payload"]["args"]["request"];
                assert_eq!(edit["action"]["kind"], "remove");
                log.lock().unwrap().push(edit["itemId"].clone());
                response(&req, json!({"ok":true}))
            }
        }),
    );
    let snapshot = json!({"type":"snapshot","cursor":0,"records":[],"projections":{"values":{
    "inbox":{"next-turn":[message("queued","q")],"next-step":[
        message("earlier","a"),message("target","b"),message("later","c")
    ]}}}});
    let handle = attach(&svc, with_snapshot(app, snapshot)).await;
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let _ = svc.load_session("real").await;
    let live = svc.session_watch("real").unwrap();
    assert!(
        host::wait_for_follow(
            &live,
            tokio::time::Instant::now() + Duration::from_secs(5),
            |v| v.ready
        )
        .await
        .unwrap()
    );
    let retract = |id: &str| {
        svc.dispatch(
            "sessions/retractSteering",
            json!({"sessionId":"real","id":id}),
        )
    };
    assert!(retract("queued").await.is_err());
    assert_eq!(retract("target").await.unwrap()["complete"], true);
    assert_eq!(*removed.lock().unwrap(), ["target", "later"]);
    handle.abort();
}

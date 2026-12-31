use super::*;
use crate::service::host_tests::{attach, response, service};
use axum::{
    Json, Router,
    extract::ws::{Message, WebSocketUpgrade},
    routing::{get, post},
};
use tokio::sync::Notify;

fn view(key: &str, phase: &str) -> Value {
    json!({"accounts":[{"key":key,"display":{"phase":phase}}]})
}

fn host(key: &'static str, settle: Arc<Notify>, closed: Arc<Notify>) -> Router {
    Router::new().route(
        "/api/remote.mux",
        get(move |ws: WebSocketUpgrade| async move {
            ws.on_upgrade(move |mut socket| async move {
                for (endpoint, value) in [
                    ("$events", json!({"type":"ready"})),
                    (WATCH, view(key, "checking")),
                ] {
                    let Some(Ok(Message::Text(open))) = socket.recv().await else {
                        panic!()
                    };
                    let request: Value = serde_json::from_str(&open).unwrap();
                    assert_eq!(request["endpoint"], endpoint);
                    assert_eq!(request["payload"]["args"], json!({}));
                    let frame = |value| {
                        Message::Text(
                            json!({"type":"item", "streamId":request["streamId"], "value":value})
                                .to_string()
                                .into(),
                        )
                    };
                    socket.send(frame(value)).await.unwrap();
                    if endpoint == WATCH {
                        tokio::select! {
                            _ = settle.notified() => {
                                socket.send(frame(view(key, "connected"))).await.unwrap();
                                socket.recv().await;
                            },
                            _ = socket.recv() => (),
                        }
                    }
                }
                closed.notify_one();
            })
        }),
    )
}

#[tokio::test]
async fn reads_follow_one_subscription_until_device_change_or_close() -> Result<()> {
    let (_dir, svc) = service();
    let settle = Arc::new(Notify::new());
    let closed = Arc::new(Notify::new());
    let first = attach(&svc, host("first", settle.clone(), closed.clone())).await;
    let read = || svc.dispatch(WATCH, json!({"subscription":"page"}));
    assert_eq!(read().await?, view("first", "checking"));
    settle.notify_one();
    let limit = Duration::from_secs(3);
    timeout(limit, async {
        while read().await.unwrap() != view("first", "connected") {
            tokio::task::yield_now().await;
        }
    })
    .await?;
    let second = attach(&svc, host("second", settle, closed.clone())).await;
    assert_eq!(read().await?, view("second", "checking"));
    timeout(limit, closed.notified()).await?;
    for _ in 0..2 {
        assert_eq!(
            svc.dispatch("connectorAccounts/close", json!({"subscription":"page"}))
                .await?,
            Value::Null
        );
    }
    timeout(limit, closed.notified()).await?;
    first.abort();
    second.abort();
    Ok(())
}

#[tokio::test]
async fn start_and_cancel_address_the_host_operation() -> Result<()> {
    let (_dir, svc) = service();
    let router = Router::new().route(
        "/api/{*method}",
        post(|Json(req): Json<Value>| async move {
            let args = &req["payload"]["args"];
            match req["method"].as_str().unwrap() {
                "connectorAccounts/start" => {
                    assert_eq!(args, &json!({"key":"sample","operation":"login"}));
                    response(&req, json!({"ok":true,"value":"example"}))
                }
                "connectorAccounts/cancel" => {
                    assert_eq!(args, &json!({"key":"sample","id":"example"}));
                    response(&req, json!({"ok":true}))
                }
                _ => panic!(),
            }
        }),
    );
    let handle = attach(&svc, router).await;
    let operation = svc
        .dispatch(
            "connectorAccounts/start",
            json!({"key":"sample","operation":"login","extra":3}),
        )
        .await?;
    assert_eq!(operation, "example");
    assert_eq!(
        svc.dispatch(
            "connectorAccounts/cancel",
            json!({"key":"sample","id":operation})
        )
        .await?,
        Value::Null
    );
    assert!(
        svc.dispatch("connectorAccounts/cancel", json!({"key":"sample"}))
            .await
            .is_err()
    );
    handle.abort();
    Ok(())
}

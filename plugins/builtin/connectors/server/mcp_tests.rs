use super::*;
use crate::service::host_tests::{attach, service};
use axum::{
    Router,
    extract::ws::{Message, WebSocketUpgrade},
    routing::get,
};

#[tokio::test]
async fn mcp_missing_watch_recovers_or_reports_unavailable_without_a_revision() {
    let ready = json!({"available":true,"revision":"r1","servers":[]});
    let mut snapshots = [Value::Null, ready.clone()].into_iter();
    let result = retry_connector_watch(|| std::future::ready(Ok(snapshots.next().unwrap()))).await;
    assert_eq!(result.unwrap(), ready);
    let absent = retry_connector_watch(|| std::future::ready(Ok(Value::Null))).await;
    assert!(
        absent
            .unwrap_err()
            .to_string()
            .contains("gateway/invocation-unavailable")
    );
    let unsupported =
        retry_connector_watch(|| std::future::ready(Ok(json!({"available":false})))).await;
    assert_eq!(unsupported.unwrap(), json!({"available":false}));
    let failed = retry_connector_watch(|| std::future::ready(Err(anyhow!("disconnected")))).await;
    assert_eq!(failed.unwrap_err().to_string(), "disconnected");
}

#[test]
fn mcp_create_uses_official_server_draft_and_void_result() {
    let draft = json!({
        "name":"demo", "transport":"stdio", "url":"", "headers":[],
        "command":"demo", "args":["--stdio"], "cwd":"",
        "env":[{"key":"KEY","value":"","secret":true,"ref":"existing"}],
        "auth":"none", "token":"", "clientId":"", "scope":""
    });
    let p = json!({"revision":"r1","draft":draft,"id":null,"extra":true});
    let (endpoint, args) = request("mcp/save", &p).unwrap();
    assert_eq!(endpoint, "connectors/saveServer");
    assert_eq!(args, json!({"revision":"r1","draft":draft}));
    assert_eq!(
        response("mcp/save", endpoint, Value::Null).unwrap(),
        Value::Null
    );
    assert!(request("mcp/save", &json!({"draft":draft})).is_err());
}

#[test]
fn mcp_writes_keep_profile_revision_and_use_only_previewed_picks() {
    let edit = json!({"draft":{"name":"demo","transport":"stdio"},"id":"server","revision":"r1"});
    assert_eq!(
        request("mcp/save", &edit).unwrap(),
        ("connectors/saveServer", edit)
    );
    assert!(request("mcp/delete", &json!({"id":"server"})).is_err());
    assert!(request("mcp/importDetected", &json!({})).is_err());
    let p = json!({"picks":[{"id":"one","digest":"a","name":"not part of pick"},{"id":"two","digest":"b"}]});
    assert_eq!(
        request("mcp/importDetected", &p).unwrap(),
        (
            "connectors/importServers",
            json!({"picks":[{"id":"one","digest":"a"},{"id":"two","digest":"b"}]})
        )
    );
}

#[tokio::test]
async fn custom_mcp_consumes_and_cancels_first_watch_snapshot() {
    let (ack, mut cancelled) = tokio::sync::mpsc::unbounded_channel();
    let app = Router::new().route(
        "/api/remote.mux",
        get(move |ws: WebSocketUpgrade| {
            let ack = ack.clone();
            async move {
                ws.on_upgrade(move |mut socket| async move {
                    for (endpoint, value) in [
                        ("$events", json!({"type":"ready","clientId":"test"})),
                        (
                            "connectors/watchServers",
                            json!({"available":true,"revision":"r1","servers":[]}),
                        ),
                    ] {
                        let Message::Text(text) = socket.recv().await.unwrap().unwrap() else {
                            panic!()
                        };
                        let open: Value = serde_json::from_str(&text).unwrap();
                        assert_eq!(open["endpoint"], endpoint);
                        assert_eq!(open["payload"], json!({"args":{}}));
                        let frame =
                            json!({"type":"item", "streamId":open["streamId"], "value":value});
                        socket
                            .send(Message::Text(frame.to_string().into()))
                            .await
                            .unwrap();
                        if endpoint == "connectors/watchServers" {
                            let Message::Text(text) = socket.recv().await.unwrap().unwrap() else {
                                panic!()
                            };
                            let cancel: Value = serde_json::from_str(&text).unwrap();
                            assert_eq!(
                                cancel,
                                json!({"type":"cancel","streamId":open["streamId"]})
                            );
                            ack.send(()).unwrap();
                        }
                    }
                })
            }
        }),
    );
    let (_dir, svc) = service();
    for action in ["mcp/list", "mcp/save"] {
        let err = svc.dispatch(action, json!({})).await.unwrap_err();
        assert!(err.to_string().contains("runtime/not-connected"));
    }
    assert!(svc.reducers.lock().unwrap().is_empty());
    let handle = attach(&svc, app).await;
    timeout(Duration::from_secs(5), async {
        let snapshot = svc.dispatch("mcp/list", json!({})).await.unwrap();
        assert_eq!(
            snapshot,
            json!({"available":true,"revision":"r1","servers":[]})
        );
        cancelled.recv().await.unwrap();
    })
    .await
    .unwrap();
    handle.abort();
}

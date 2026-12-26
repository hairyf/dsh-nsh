use super::*;
use axum::{
    Router,
    extract::ws::{Message, WebSocketUpgrade},
    routing::get,
};

#[tokio::test]
async fn disconnected_management_and_unavailable_side_branch_never_mutate_local_state() {
    let dir = tempfile::tempdir().unwrap();
    let service = DshNshService::new(dir.path().to_owned(), "nsh".into(), 4820).unwrap();
    for action in [
        "schedules/list",
        "schedules/run",
        "mcp/list",
        "mcp/save",
        "plugins/list",
        "plugins/install",
    ] {
        let err = service.management(action, json!({})).await.unwrap_err();
        assert!(err.to_string().contains("runtime/not-connected"));
    }
    let err = service
        .management("btw/ask", json!({"sessionId":"s","question":"why?"}))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("btw/unsupported"));
    assert!(service.reducers.lock().unwrap().is_empty());
}

#[tokio::test]
async fn transient_empty_lock_does_not_reject_a_write() {
    let dir = tempfile::tempdir().unwrap();
    let lock = dir.path().join("package.json.lock");
    std::fs::write(&lock, b"").unwrap();
    tokio::join!(biased; async { check_profile_lock(&lock, "nsh").await.unwrap() }, async {
        std::fs::remove_file(&lock).unwrap();
    });
}

#[tokio::test]
async fn incomplete_profile_lock_stops_writes_without_changing_the_lock_or_blocking_reads() {
    let dir = tempfile::tempdir().unwrap();
    let service = DshNshService::new(dir.path().to_owned(), "nsh".into(), 4820).unwrap();
    let profile = dir.path().join("profiles/nsh");
    std::fs::create_dir_all(&profile).unwrap();
    let lock = profile.join("package.json.lock");
    std::fs::write(&lock, b"").unwrap();
    let app = Router::new().route(
        "/",
        get(|| async { (axum::http::StatusCode::SEE_OTHER, [("set-cookie", "dsh-auth-test=local; Path=/")], "") }),
    ).route("/api/pluginManager/installBundle", axum::routing::post(|axum::Json(body): axum::Json<Value>| async move {
        assert_eq!(body["payload"]["args"]["spec"], "example");
        axum::Json(json!({"rpcId":body["rpcId"], "result":{"ok":true,"value":{"application":"applied"}}}))
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let conn = DshConnection::connect(&format!("http://{addr}"), "test", true).await.unwrap();
    *service.connection.write().await = Some(conn);
    let args = json!({"id":"example", "name":"example", "enabled":false, "spec":"example"});
    for action in ["plugins/toggleBundle", "plugins/toggle", "plugins/remove", "plugins/install"] {
        let err = service.management(action, args.clone()).await.unwrap_err();
        assert!(err.to_string().contains("plugins/incomplete-profile-lock"), "{err}");
    }
    let remote = service.management_request(service.host_connection().await.unwrap(), "plugins/install", args.clone(), true).await.unwrap();
    assert_eq!(remote["application"], "applied");
    assert_eq!(std::fs::metadata(&lock).unwrap().len(), 0);
    let read = service.management("plugins/bundles", json!({})).await.unwrap_err();
    assert!(read.to_string().contains("404")); // reached the mock Host
    std::fs::write(&lock, b"123\n").unwrap();
    let write = service.management("plugins/toggleBundle", args).await.unwrap_err();
    assert!(write.to_string().contains("404")); // PID recovery belongs to DSH
    assert_eq!(std::fs::read(&lock).unwrap(), b"123\n");
    handle.abort();
}

#[test]
fn target_schedule_keeps_revisions_destinations_and_conflicts() {
    let create = json!({"title":"Check", "prompt":"verify", "timing":{"kind":"every","every_seconds":3600}, "target":{"kind":"new_once"}});
    assert_eq!(
        request("schedules/save", &create).unwrap(),
        ("schedule/create", json!({"request":create}))
    );
    let task = json!({"id":"t", "target":{"kind":"new_once"}, "updatedAt":"r1"});
    let edit = json!({"task":task, "patch":{"title":"Review"}});
    assert_eq!(
        request("schedules/save", &edit).unwrap(),
        (
            "schedule/edit",
            json!({"request":{
                "id":"t", "action":"update", "expectedUpdatedAt":"r1", "patch":{"title":"Review"}
            }})
        )
    );
    let conflict = json!({"id":"t","code":"schedule_conflict"});
    assert!(
        response("schedules/save", "schedule/edit", &edit, conflict)
            .unwrap_err()
            .to_string()
            .contains("schedule_conflict")
    );
    let no_revision = json!({"task":{"id":"t","target":{"kind":"new"}}});
    assert_eq!(
        request("schedules/delete", &no_revision).unwrap(),
        (
            "schedule/edit",
            json!({"request":{
                "id":"t", "action":"delete", "expectedUpdatedAt":null
            }})
        )
    );
    assert_eq!(
        request("schedules/run", &edit).unwrap(),
        ("schedule/run", json!({"request":{"id":"t"}}))
    );
    let delivered = json!({"id":"t", "target":{"kind":"session","sessionId":"recipient"}, "lastDelivery":{"targetSessionId":"recipient"}});
    assert_eq!(
        response("schedules/run", "schedule/run", &edit, delivered.clone()).unwrap(),
        delivered
    );
    assert_eq!(
        request("schedules/history", &edit).unwrap(),
        ("schedule/history", json!({"request":{"id":"t","limit":20}}))
    );
    assert!(request("schedules/delete", &json!({"id":"t"})).is_err());
}

#[test]
fn legacy_schedule_only_removes_catalog_metadata_and_queues_to_the_owner() {
    let task = json!({"id":"t", "sessionId":"owner", "status":"inactive", "lastDelivery":{}, "prompt":"check", "kind":"every", "everySeconds":900});
    let p = json!({"task":task, "timeZone":"Asia/Shanghai", "patch":{"timing":{"kind":"every","every_seconds":1200}}});
    assert_eq!(
        request("schedules/save", &p).unwrap(),
        (
            "schedule/update",
            json!({"request":{
                "id":"t", "sessionId":"owner", "expected":{"id":"t","prompt":"check","kind":"every","everySeconds":900},
                "change":{"kind":"every","every_seconds":1200}
            }})
        )
    );
    let (endpoint, args) = request("schedules/run", &p).unwrap();
    assert_eq!(endpoint, "session/prompt");
    let req = &args["request"];
    assert_eq!(req["clientTimeZone"], "Asia/Shanghai");
    assert_eq!(req["mode"], "queue");
    assert_eq!(req["sessionId"], "owner");
    assert_eq!(req["content"], json!([{"type":"text","text":"check"}]));
    assert!(req["requestId"].is_string());
    assert!(response("schedules/save", "schedule/update", &p, json!([])).is_err());
    assert!(
        response("schedules/run", endpoint, &p, Value::Null)
            .unwrap()
            .is_null()
    );
}

#[tokio::test]
async fn mcp_missing_watch_recovers_or_reports_unavailable_without_a_revision() {
    let ready = json!({"available":true,"revision":"r1","servers":[]});
    let mut snapshots = [Value::Null, ready.clone()].into_iter();
    let result = retry_connector_watch(|| std::future::ready(Ok(snapshots.next().unwrap()))).await;
    assert_eq!(result.unwrap(), ready);
    let absent = retry_connector_watch(|| std::future::ready(Ok(Value::Null))).await;
    assert!(absent.unwrap_err().to_string().contains("gateway/invocation-unavailable"));
    let unsupported = retry_connector_watch(|| std::future::ready(Ok(json!({"available":false})))).await;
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
        response("mcp/save", endpoint, &p, Value::Null).unwrap(),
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

#[test]
fn plugin_install_sends_only_the_pinned_identity_and_explicit_options() {
    let mut p = json!({"spec":"@scope/pkg@1.0.0-rc.1", "requestId":"review",
        "registry":"https://example.org/", "approvedBuilds":["pending"], "allowBuilds":true});
    assert_eq!(request("plugins/install", &p).unwrap().1, json!({
        "spec":"@scope/pkg@1.0.0-rc.1", "options":{"requestId":"review", "registry":"https://example.org/",
        "approvedBuilds":["pending"], "expected":{"name":"@scope/pkg","version":"1.0.0-rc.1"}}}));
    assert_eq!(request("plugins/inspect", &p).unwrap().1["options"], json!({"registry":"https://example.org/"}));
    p["expected"] = json!({"name":"other","version":"1.0.0-rc.1"});
    assert!(request("plugins/install", &p).is_err());
    assert_eq!(request("plugins/install", &json!({"spec":"pkg"})).unwrap().1, json!({"spec":"pkg"}));
}

#[test]
fn plugin_operations_distinguish_entry_from_bundle_and_preserve_host_outcome() {
    let p = json!({"id":"loader","name":"pkg","enabled":false});
    assert_eq!(
        request("plugins/toggle", &p).unwrap(),
        (
            "pluginManager/setPluginEnabled",
            json!({"id":"loader","enabled":false})
        )
    );
    assert_eq!(
        request("plugins/toggleBundle", &p).unwrap(),
        (
            "pluginManager/setBundleEnabled",
            json!({"name":"pkg","enabled":false})
        )
    );
    assert_eq!(
        request("plugins/remove", &p).unwrap(),
        ("pluginManager/removeBundle", json!({"name":"pkg"}))
    );
    let install = json!({"spec":"pkg@1.0.0","saveExact":true,"enabled":false,"registry":null});
    assert_eq!(
        request("plugins/install", &install).unwrap(),
        (
            "pluginManager/installBundle",
            json!({"spec":"pkg@1.0.0","options":{"saveExact":true,"enabled":false,
                "expected":{"name":"pkg","version":"1.0.0"}}})
        )
    );
    let failed = json!({"application":"failed", "pendingBuilds":["build"],"error":{"code":"operation-error"}});
    assert_eq!(
        response(
            "plugins/install",
            "pluginManager/installBundle",
            &install,
            failed.clone()
        )
        .unwrap(),
        failed
    );
    let catalog = json!([{"name":"profile","installed":true}, {"name":"pkg","official":true,"availability":"missing","installTarget":{"spec":"pkg@1.0.0"}}]);
    assert_eq!(
        response(
            "plugins/market",
            "pluginManager/listBundles",
            &json!({}),
            catalog.clone()
        )
        .unwrap(),
        json!([catalog[1]])
    );
}

#[tokio::test]
async fn custom_mcp_consumes_and_cancels_first_watch_snapshot() {
    let (ack, mut cancelled) = tokio::sync::mpsc::unbounded_channel();
    let app = Router::new()
        .route(
            "/",
            get(|| async { (axum::http::StatusCode::SEE_OTHER,[("set-cookie", "dsh-auth-test=local; Path=/")], "") }),
        )
        .route(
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
                                let Message::Text(text) = socket.recv().await.unwrap().unwrap()
                                else {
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
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let conn = DshConnection::connect(&format!("http://{addr}"), "test", true)
        .await
        .unwrap();
    timeout(Duration::from_secs(5), async {
        let snapshot = first_snapshot(&conn, "connectors/watchServers")
            .await
            .unwrap();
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

use super::*;
use axum::{
    Json, Router,
    extract::ws::{Message, WebSocket, WebSocketUpgrade},
    routing::{get, post},
};
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::time::{Duration, timeout};

fn service() -> (tempfile::TempDir, DshNshService) {
    let dir = tempfile::tempdir().unwrap();
    let svc = DshNshService::new(dir.path().to_owned(), "nsh".into(), 4820).unwrap();
    (dir, svc)
}

async fn attach(svc: &DshNshService, app: Router) -> tokio::task::JoinHandle<()> {
    let app = app.route(
        "/",
        get(|| async { (axum::http::StatusCode::SEE_OTHER,[("set-cookie", "dsh-auth-test=local; Path=/")], "") }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    *svc.connection.write().await = Some(
        DshConnection::connect(&format!("http://{addr}"), "test", true)
            .await
            .unwrap(),
    );
    handle
}

fn response(req: &Value, result: Value) -> Json<Value> {
    Json(json!({"type":"server-response","rpcId":req["rpcId"],"result":result}))
}

#[tokio::test]
async fn silent_initial_inventory_times_out_and_can_retry() {
    let (_dir, svc) = service();
    let first = Arc::new(AtomicBool::new(true));
    let app = Router::new().route("/api/session/list", post(move |Json(req): Json<Value>| {
        let first = first.clone();
        async move {
            if first.swap(false, Ordering::SeqCst) {
                std::future::pending::<()>().await;
            }
            response(&req, json!({"ok":true,"value":{"items":[]}}))
        }
    }));
    let handle = attach(&svc, app).await;
    let conn = svc.host_connection().await.unwrap();
    let err = svc.initial_inventory(&conn, Duration::from_millis(500)).await.unwrap_err();
    assert!(err.to_string().contains("runtime/initial-inventory-timeout"));
    svc.initial_inventory(&conn, Duration::from_secs(3)).await.unwrap();
    handle.abort();
}

async fn snapshot_socket(mut socket: WebSocket, snapshot: Value) -> (WebSocket, Value) {
    for (endpoint, value) in [("$events", json!({"type":"ready","clientId":"watch"})),
        ("session/follow", snapshot)] {
        let Message::Text(open) = socket.recv().await.unwrap().unwrap() else { panic!() };
        let request: Value = serde_json::from_str(&open).unwrap();
        assert_eq!(request["endpoint"], endpoint);
        let stream = &request["streamId"];
        socket.send(Message::Text(json!({"type":"item","streamId":stream,"value":value})
            .to_string().into())).await.unwrap();
        if endpoint == "session/follow" {
            return (socket, stream.clone());
        }
    }
    unreachable!()
}

fn with_snapshot(app: Router, snapshot: Value) -> Router {
    app.route("/api/remote.mux", get(move |ws: WebSocketUpgrade| async move {
        ws.on_upgrade(move |socket| async move {
            let (mut socket, _) = snapshot_socket(socket, snapshot).await;
            while let Some(Ok(Message::Text(_))) = socket.recv().await {}
        })
    }))
}

#[tokio::test]
async fn follow_recovers_before_snapshot_and_receives_large_frame_then_live_event() {
    let (_dir, svc) = service();
    let app = Router::new().route("/api/remote.mux", get(|ws: WebSocketUpgrade| async move {
        ws.on_upgrade(|mut socket| async move {
            for endpoint in ["$events", "session/follow"] {
                let Message::Text(open) = socket.recv().await.unwrap().unwrap() else { panic!() };
                let req: Value = serde_json::from_str(&open).unwrap();
                assert_eq!(req["endpoint"], endpoint);
                let item = |value: Value| Message::Text(json!({"type":"item","streamId":req["streamId"],"value":value}).to_string().into());
                if endpoint == "$events" {
                    socket.send(item(json!({"type":"ready","clientId":"test"}))).await.unwrap();
                    continue;
                }
                let args = &req["payload"]["args"]["request"];
                assert_eq!(args["address"]["sessionId"], "real");
                if args["maxMessages"] == 500 {
                    socket.send(Message::Close(None)).await.unwrap();
                    return;
                }
                assert_eq!(args["maxMessages"], 50);
                let snapshot = json!({"type":"snapshot","cursor":1,"records":[
                    {"event":{"seq":1,"type":"user/message","data":message("u","history")}}
                ],"padding":"x".repeat(17 * 1024 * 1024)});
                socket.send(item(snapshot)).await.unwrap();
                socket.send(item(json!({"type":"event","event":{"seq":2,"type":"assistant/message",
                    "data":{"message":{"content":[{"type":"text","text":"live"}]}}}}))).await.unwrap();
            }
            while let Some(Ok(Message::Text(_))) = socket.recv().await {}
        })
    }));
    let handle = attach(&svc, app).await;
    let mut slot = None;
    let live = svc.watch_address(svc.connection.read().await.clone().unwrap(), &mut slot,
        TranscriptReducer::new("real"), json!({"kind":"session","sessionId":"real"}));
    assert!(host::wait_for_follow(&live, tokio::time::Instant::now() + Duration::from_secs(12),
        |state| state.ready && state.current().state.cursor == 2).await.unwrap());
    let rows = live.lock().unwrap().current().state.items;
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].text, "hello");
    assert_eq!(rows[1].text, "live");
    handle.abort();
}

#[test]
fn recent_uses_turn_start_for_active_and_last_activity_for_idle() {
    let (_dir, svc) = service();
    svc.install_host_inventory(svc.children.begin_list(), &[
        json!({"sessionId":"active","running":true,"updatedAt":99,"projections":{"values":{"dshRecentTurnStartedAt":40}},"projectionValues":{"dshRecentTurnStartedAt":30}}),
        json!({"sessionId":"idle","updatedAt":10,"projectionValues":{"dshRecentLastTurnAt":60}}),
    ]).unwrap();
    assert_eq!(svc.session_summary("active").unwrap().updated_at, 40);
    assert_eq!(svc.session_summary("idle").unwrap().updated_at, 60);
}

fn create_route() -> Router {
    Router::new().route("/api/session/create", post(|Json(req): Json<Value>| async move {
        response(&req, json!({"ok":true,"value":{"sessionId":"real"}}))
    }))
}

#[tokio::test]
async fn attachments_are_session_scoped_and_documents_use_binary_receipts() {
    let (_dir, svc) = service();
    let app = create_route()
        .route("/api/session/attachment", post(|Json(req): Json<Value>| async move {
            let request = &req["payload"]["args"]["request"];
            let image = &request["attachment"];
            assert_eq!(request["sessionId"], "real");
            assert_eq!(image["originalDimensions"]["width"], 200);
            assert_eq!(image["width"], 100);
            assert!(image.get("path").is_none());
            let mut reference = image.clone();
            if image["attachmentId"] == "mismatch" { reference["attachmentId"] = json!("other"); }
            response(&req, json!({"ok":true,"value":{"attachment":reference,"data":"iVBORw0KGgo="}}))
        }))
        .route("/api/session/uploadFileBinary", post(|uri: axum::http::Uri, bytes: axum::body::Bytes| async move {
            assert_eq!(uri.query(), Some("sessionId=real&name=notes.pdf"));
            assert_eq!(&bytes[..], b"%PDF");
            Json(json!({"ok":true,"value":{"receiptId":"receipt","file":{"attachmentId":"doc","bytes":4,"name":"notes.pdf"}}}))
        }));
    let records: Vec<_> = [(1, "image"), (2, "mismatch"), (3, "document")].into_iter().map(|(seq, id)| {
        json!({"event":{"seq":seq,"type":"user/message","data":{"source":{"kind":"user"},
            "content":[{"type":if seq == 3 { "file" } else { "image" },"attachment":{"attachmentId":id,
            "mediaType":"image/png","bytes":8,"width":100,"height":60,"path":"never-read",
            "originalDimensions":{"width":200,"height":120}}}]}}})
    }).collect();
    let app = with_snapshot(app, json!({"type":"snapshot","cursor":3,"records":records}));
    let handle = attach(&svc, app).await;
    let mut events = svc.subscribe();
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let _ = svc.load_session("real").await;
    timeout(Duration::from_secs(5), async {
        loop {
            if let ServerEvent::TranscriptUpdated { transcript } = events.recv().await.unwrap()
                && transcript.cursor == 3 {
                assert_eq!(transcript.items[0].attachments[0].width, Some(100));
                break;
            }
        }
    }).await.unwrap();
    svc.reducers.lock().unwrap().remove("real");
    let get = |id: &str| svc.session_image(json!({"sessionId":"real","attachmentId":id,"width":999}));
    assert_eq!(get("image").await.unwrap(), "data:image/png;base64,iVBORw0KGgo=");
    for id in ["mismatch", "unknown", "document"] { assert!(get(id).await.is_err()); }
    let upload = |name: &str| svc.upload_document(json!({"sessionId":"real","name":name,"data":"JVBERg=="}));
    assert!(upload("../notes.pdf").await.is_err());
    assert_eq!(upload("notes.pdf").await.unwrap(), json!({"type":"file","receiptId":"receipt"}));
    handle.abort();
}

#[tokio::test]
async fn jobs_watch_owns_status_and_kill_only_acknowledges() {
    let (_dir,svc)=service();
    let app=create_route().route("/api/remote.mux",get(|ws:WebSocketUpgrade|async move {
        ws.on_upgrade(|socket| async move {
            let (mut socket, _)=snapshot_socket(socket,json!({"type":"snapshot","cursor":0,"records":[]})).await;
            let Message::Text(open)=socket.recv().await.unwrap().unwrap() else {panic!()};
            let req:Value=serde_json::from_str(&open).unwrap();
            assert_eq!(req["endpoint"],"job/list");
            assert_eq!(req["payload"]["args"]["request"]["sessionId"],"real");
            let frame=json!({"type":"item","streamId":req["streamId"],"value":{"jobs":[
                {"id":"j","label":"sample","status":"running","output":{"total":7}}
            ]}});
            socket.send(Message::Text(frame.to_string().into())).await.unwrap();
            while let Some(Ok(Message::Text(_)))=socket.recv().await {}
        })
    })).route("/api/job/kill",post(|Json(req):Json<Value>|async move {
        let result=match req["payload"]["args"]["request"]["jobId"].as_str().unwrap() {
            "j"=>json!({"ok":true,"value":{"outcome":"requested"}}),
            "done"=>json!({"ok":true,"value":{"outcome":"already-finished"}}),
            "bad"=>json!({"ok":true,"value":{}}),
            _=>json!({"ok":false,"error":{"code":"job/not-found","message":"absent"}}),
        };
        response(&req,result)
    }));
    let handle=attach(&svc,app).await;
    let mut events=svc.subscribe();
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let _=svc.load_session("real").await;
    timeout(Duration::from_secs(3),async {
        loop {
            if let ServerEvent::TranscriptUpdated {transcript}=events.recv().await.unwrap() && !transcript.jobs.is_empty(){break;}
        }
    }).await.unwrap();
    let kill=|id:&str|svc.kill_job(json!({"sessionId":"real","jobId":id}));
    assert_eq!(kill("j").await.unwrap(),true);
    assert_eq!(kill("done").await.unwrap(),false);
    assert!(kill("bad").await.is_err());
    assert!(kill("missing").await.unwrap_err().to_string().contains("job/not-found"));
    let after=svc.list_jobs(json!({"sessionId":"real"})).unwrap();
    assert_eq!(after[0]["status"],"running");
    assert_eq!(after[0]["outputBytes"],7);
    handle.abort();
}

fn message(id: &str, request: &str) -> Value {
    json!({"id":id,"role":"user","content":[{"type":"text","text":"hello"}],
        "source":{"kind":"user","rpcId":request}})
}

fn splice(seq: u64, count: usize, inserted: Vec<Value>) -> Value {
    json!({"type":"agent/inbox/spliced","seq":seq,"data":{
        "target":"next-turn","start":0,"removedCount":count,"inserted":inserted}})
}

fn end(seq: u64, reason: &str) -> Value {
    json!({"type":"turn/end","seq":seq,"data":{"reason":{"kind":reason}}})
}

#[tokio::test]
async fn offline_or_invalid_creation_never_persists_a_dsh_id() {
    let (_dir, svc) = service();
    let create = json!({"backend":"dsh"});
    assert!(
        svc.create_session(create.clone())
            .await
            .unwrap_err()
            .to_string()
            .contains("runtime/not-connected")
    );
    let handle = attach(
        &svc,
        Router::new().route(
            "/api/session/create",
            post(|Json(req): Json<Value>| async move {
                response(&req, json!({"ok":true,"value":{"id":"wrong-field"}}))
            }),
        ),
    )
    .await;
    assert!(
        svc.create_session(create)
            .await
            .unwrap_err()
            .to_string()
            .contains("sessionId")
    );
    assert!(svc.state.lock().unwrap().local_sessions.is_empty());
    let err = svc.create_session(json!({"backend":"legacy"})).await.unwrap_err();
    assert_eq!(err.to_string(), "session/unsupported-backend");
    assert!(svc.state.lock().unwrap().local_sessions.is_empty());
    handle.abort();
}

#[tokio::test]
async fn host_id_list_and_resume_use_wire_fields_and_prompt_failure_is_not_a_reply() {
    let (_dir, svc) = service();
    let resumed = Arc::new(AtomicBool::new(false));
    let flag = resumed.clone();
    let app = Router::new()
        .route("/api/session/create",post(move |Json(req):Json<Value>|async move {
            let args=&req["payload"]["args"]["request"];
            if args["sessionId"] == "saved" {
                assert_eq!(*args,json!({"sessionId":"saved"}));
                flag.store(true, Ordering::SeqCst);
                response(&req,json!({"ok":true,"value":{"sessionId":"saved"}}))
            } else {
                assert!(args["cwd"].is_string());
                response(&req,json!({"ok":true,"value":{"sessionId":"real","agentPreset":"actual"}}))
            }
        }))
        .route("/api/session/list",post(|Json(req):Json<Value>|async move {
            assert_eq!(req["payload"]["args"],json!({"_request":{}}));
            response(&req,json!({"ok":true,"value":{"items":[{"sessionId":"saved","cwd":"/ws","agentAvailable":false,"projections":{"values":{"title":"Restored"}}}]}}))
        }))
        .route("/api/session/prompt",post(|Json(req):Json<Value>|async move {
            let args=&req["payload"]["args"]["request"];
            assert_eq!(args["sessionId"],"saved");
            assert_eq!(args["content"][0]["text"],"hello");
            assert_eq!(args["mode"],"queue");
            assert!(args["requestId"].is_string());
            response(&req,json!({"ok":false,"error":{"code":"session/writer-held","message":"busy"}}))
        }));
    let handle = attach(&svc, with_snapshot(app, json!({"type":"snapshot","cursor":0,"records":[]}))).await;
    let created = svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    assert_eq!(created["id"], "real");
    assert_eq!(created["preset"], "actual");
    let list = svc.list_sessions(json!({})).await.unwrap();
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["id"], "saved");
    assert_eq!(list[0]["title"], "Restored");
    let err = svc
        .prompt_session(json!({"sessionId":"saved","text":"hello"}))
        .await
        .unwrap_err();
    assert!(resumed.load(Ordering::SeqCst));
    assert!(err.to_string().contains("session/writer-held"));
    let tr = svc.get_or_create_transcript("saved");
    assert!(!tr.running && tr.items.is_empty());
    handle.abort();
}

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
    assert!(host::wait_for_follow(&live, tokio::time::Instant::now() + Duration::from_secs(5), |v| v.ready).await.unwrap());
    assert_eq!(svc.dispatch("sessions/rewindAvailable", json!({})).await.unwrap(), true);
    let preview = |seq| svc.dispatch("sessions/rewindPreview", json!({"sessionId":"real","seq":seq}));
    assert!(preview(2).await.is_err());
    let result = preview(1).await.unwrap();
    assert_eq!(result["files"]["available"], false);
    assert_eq!(result["withdraw"]["text"], "hello");
    assert!(result.get("cwd").is_none());
    let commit = |token: Value, mode: &str| svc.dispatch("sessions/rewindCommit", json!({
        "sessionId":"real","token":token,"mode":mode,"seq":2,"headSeq":99
    }));
    assert!(commit(result["token"].clone(), "both").await.is_err());
    let token = preview(1).await.unwrap()["token"].clone();
    assert!(commit(result["token"].clone(), "conversation").await.is_err());
    let outcome = commit(token.clone(), "conversation").await.unwrap();
    assert_eq!(outcome["conversation"]["rewound"], true);
    assert!(live.lock().unwrap().reducer.state.items.is_empty());
    assert!(commit(token, "conversation").await.unwrap_err().to_string().contains("preview-expired"));
    handle.abort();
}

#[tokio::test]
async fn rewind_forks_before_delivery_and_never_mutates_the_source() {
    let (_dir, svc) = service();
    let app = create_route()
        .route("/api/session/fork",post(|Json(req):Json<Value>|async move {
            let args=&req["payload"]["args"]["request"];
            assert_eq!(args["sessionId"],"real");
            let child=match args["atSeq"].as_u64().unwrap() {
                1 => "edit", 2 => "whole-turn", 8 => "branch", _ => panic!("wrong prefix"),
            };
            response(&req,json!({"ok":true,"value":{"sessionId":child}}))
        }))
        .route("/api/session/projections",post(|Json(req):Json<Value>|async move {
            let id=&req["payload"]["args"]["request"]["sessionId"];
            if id=="branch" {return response(&req,json!({"ok":true,"value":null}));}
            if id=="whole-turn" {return response(&req,json!({"ok":true,"value":{"values":{}}}));}
            assert_eq!(id,"edit");
            response(&req,json!({"ok":true,"value":{"values":{"inbox":{"next-turn":[message("queued", "q")]}}}}))
        }))
        .route("/api/session/updateQueue",post(|Json(req):Json<Value>|async move {
            assert_eq!(req["payload"]["args"]["request"],json!({"sessionId":"edit","itemId":"queued","action":{"kind":"remove"}}));
            response(&req,json!({"ok":false,"error":{"code":"busy","message":"still queued"}}))
        }));
    let snapshot=json!({"type":"snapshot","cursor":8,"records":[
        {"event":{"seq":1,"type":"model/selection","data":{"model":"test"}}},
        {"event":splice(2,0,vec![])},
        {"event":{"seq":3,"type":"turn/start","data":{"turn":17}}},
        {"event":{"seq":4,"type":"step/start"}},
        {"event":{"seq":5,"type":"system/message"}},
        {"event":{"seq":6,"type":"user/message","data":message("u","p")}},
        {"event":{"seq":7,"type":"assistant/message","data":{"message":{"content":[{"type":"text","text":"ok"}]}}}},
        {"event":end(8,"completed")}
    ]});
    let handle=attach(&svc,with_snapshot(app,snapshot)).await;
    let mut events=svc.subscribe();
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let _=svc.load_session("real").await;
    timeout(Duration::from_secs(5),async {
        loop { if let ServerEvent::TranscriptUpdated {transcript}=events.recv().await.unwrap() && transcript.cursor==8 {break;} }
    }).await.unwrap();
    let result=svc.dispatch("sessions/rewind",json!({"sessionId":"real","seq":6})).await.unwrap();
    assert_eq!(result["id"],"edit");
    assert_eq!(result["restoredPrompt"],"hello");
    assert_eq!(result["leftQueued"],1);
    let rewind=svc.dispatch("sessions/rewind",json!({"sessionId":"real","seq":6,"scope":"turn"})).await.unwrap();
    assert_eq!(rewind["id"],"whole-turn");
    assert_eq!(rewind["restoredPrompt"],"hello");
    assert_eq!(rewind["leftQueued"],0);
    assert!(svc.dispatch("sessions/rewind",json!({"sessionId":"real","seq":6,"scope":"invalid"})).await.is_err());
    let branch=svc.dispatch("sessions/fork",json!({"sessionId":"real","seq":7})).await.unwrap();
    assert_eq!(branch["id"],"branch");
    assert_eq!(branch["queueStateUnknown"],true);
    assert!(svc.dispatch("sessions/rewind",json!({"sessionId":"real","seq":7})).await.is_err());
    let tr=svc.load_session("real").await.unwrap();
    assert_eq!(tr["items"][1]["text"],"ok");
    assert_eq!(tr["items"][0]["turn"],17);
    assert_eq!(tr["items"][1]["turn"],17);
    assert_eq!(tr["cursor"],8);
    handle.abort();
}

#[tokio::test]
async fn follow_restores_streams_and_keeps_waterfall_until_host_ack() {
    let (_dir, svc) = service();
    let app=Router::new()
        .route("/api/session/create",post(|Json(req):Json<Value>|async move {
            response(&req,json!({"ok":true,"value":{"sessionId":"real"}}))
        }))
        .route("/api/$events/result",post(|Json(req):Json<Value>|async move {
            let args=&req["payload"]["args"];
            assert_eq!(args["clientId"],"generation");
            if args["eventId"]=="a" {
                assert_eq!(args["outcome"],json!({"kind":"result","value":"rejected"}));
                response(&req,json!({"ok":false,"error":{"message":"not acknowledged"}}))
            } else {
                assert_eq!(args["outcome"]["kind"],"rejected");
                response(&req,json!({"ok":true}))
            }
        }))
        .route("/api/remote.mux",get(|ws:WebSocketUpgrade|async move { ws.on_upgrade(|mut socket| async move {
            let Message::Text(first) = socket.recv().await.unwrap().unwrap() else { panic!() };
            let host:Value=serde_json::from_str(&first).unwrap();
            assert_eq!(host["endpoint"],"$events");
            let frame=|id:&Value,v:Value| Message::Text(json!({"streamId":id,"type":"item","value":v}).to_string().into());
            socket.send(frame(&host["streamId"],json!({"type":"ready","clientId":"generation"}))).await.unwrap();
            let Message::Text(next) = socket.recv().await.unwrap().unwrap() else { panic!() };
            let follow:Value=serde_json::from_str(&next).unwrap();
            assert_eq!(follow["endpoint"],"session/follow");
            assert_eq!(follow["payload"]["args"]["request"]["address"],json!({"kind":"session","sessionId":"real"}));
            for item in [
                json!({"type":"snapshot","cursor":2,"records":[{"event":{"type":"turn/start","seq":1}},{"event":{"type":"user/message","seq":2,"data":{"source":{"kind":"user"},"content":[{"type":"text","text":"history"}]}}}]}),
                json!({"type":"assistant-stream","frame":{"type":"start","revision":1}}),
                json!({"type":"assistant-stream","frame":{"type":"chunk","revision":2,"chunk":{"type":"text-delta","text":"partial"}}}),
                json!({"type":"assistant-stream","frame":{"type":"end","revision":3,"outcome":{"kind":"committed"}}}),
                json!({"type":"event","event":{"type":"assistant/message","seq":3,"data":{"message":{"content":[{"type":"text","text":"final"}]}}}}),
                json!({"type":"event","event":{"type":"turn/end","seq":4,"data":{"reason":{"kind":"error","error":{"code":"MISSING_CREDENTIAL","message":"Configure provider"}}}}}),
            ] { socket.send(frame(&follow["streamId"],item)).await.unwrap(); }
            for item in [
                json!({"type":"waterfall","event":"approval/request","eventId":"a","agentId":"real","request":{"toolName":"read"}}),
                json!({"type":"waterfall","event":"user-questions/request","eventId":"q","agentId":"real","request":{"questions":[{"id":"first","question":"Proceed?","intent":{"kind":"plan-review"},"detail":"plan"}]}}),
            ] { socket.send(frame(&host["streamId"],item)).await.unwrap(); }
            while let Some(Ok(Message::Text(_)))=socket.recv().await {}
        }) }));
    let handle = attach(&svc, app).await;
    let mut events = svc.subscribe();
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    assert_eq!(
        svc.load_session("real").await.unwrap_err().to_string(),
        "session/snapshot-pending"
    );
    let mut streamed = false;
    timeout(Duration::from_secs(5), async {
        loop {
            if let ServerEvent::TranscriptUpdated { transcript } = events.recv().await.unwrap() {
                streamed |= transcript.items.iter().any(|i| i.text == "partial");
                if !transcript.questions.is_empty() {
                    break;
                }
            }
        }
    })
    .await
    .unwrap();
    assert!(streamed);
    let tr = svc.load_session("real").await.unwrap();
    assert_eq!(tr["items"].as_array().unwrap().len(), 2);
    assert_eq!(tr["items"][0]["text"], "history");
    assert_eq!(tr["items"][1]["text"], "final");
    assert_eq!(tr["turnError"], "MISSING_CREDENTIAL: Configure provider");
    assert_eq!(
        tr["questions"][0]["questions"][0]["intent"]["kind"],
        "plan-review"
    );
    assert!(
        svc.respond_approval(json!({"sessionId":"real","eventId":"a","decision":"rejected"}))
            .await
            .unwrap_err()
            .to_string()
            .contains("not acknowledged")
    );
    svc.respond_question(json!({"sessionId":"real","eventId":"q","cancel":true}))
        .await
        .unwrap();
    let tr = svc.load_session("real").await.unwrap();
    assert_eq!(tr["approvals"][0]["eventId"], "a");
    assert_eq!(tr["questions"], json!([]));
    handle.abort();
}

#[tokio::test]
async fn inbox_claims_recover_only_unread_input_and_never_invent_running() {
    let (_dir, svc) = service();
    let app = create_route().route("/api/session/prompt", post(|Json(req): Json<Value>| async move {
        let prompt = &req["payload"]["args"]["request"];
        assert_eq!(prompt["mode"], "queue");
        assert_eq!(prompt["requestId"], "mine");
        response(&req, json!({"ok":true}))
    }));
    let snapshot = json!({"type":"snapshot","cursor":0,"records":[],"projections":{"values":{
        "inbox":{"next-turn":[],"next-step":[message("foreign","other")]}}}});
    let handle = attach(&svc, with_snapshot(app, snapshot)).await;
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let tr = svc.prompt_session(json!({"sessionId":"real","text":"hello","mode":"steer",
        "requestId":"mine","attachments":[{"type":"file","receiptId":"receipt"}]})).await.unwrap();
    assert_eq!(tr["running"], false);
    assert_eq!(tr["items"], json!([]));
    assert_eq!(tr["queue"][0]["mode"], "now");
    assert_eq!(tr["queue"][1]["slot"], "next-step");
    let live = svc.follow.lock().unwrap().as_ref().unwrap().live.clone();
    let mut view = live.lock().unwrap();
    let insert = splice(1, 0, vec![message("host-id", "mine")]);
    view.durable(insert.clone()).unwrap();
    view.durable(insert).unwrap();
    assert_eq!(view.inbox.placed().len(), 2);
    assert_eq!(view.inbox.placed()[0].id, "host-id");
    view.durable(json!({"seq":2,"type":"turn/start"})).unwrap();
    view.durable(splice(3, 1, vec![])).unwrap();
    view.durable(end(0, "completed")).unwrap();
    assert!(view.current().state.running);
    assert!(view.inbox.placed()[0].inbox_id.is_none());
    view.snapshot(&json!({"cursor":3,"records":[],"projections":{"values":{"inbox":{}}}})).unwrap();
    assert!(!view.inbox.placed()[0].failed);
    view.durable(end(4, "interrupted")).unwrap();
    let failed = view.inbox.placed();
    assert!(failed[0].failed);
    assert_eq!(failed[0].failure_seq, Some(4));
    assert_eq!(failed[0].attachments[0]["receiptId"], "receipt");
    assert!(!view.current().state.running);
    view.durable(splice(5, 0, vec![message("restored", "mine")])).unwrap();
    assert!(!view.inbox.placed()[0].failed);
    let mut cancel = splice(6, 1, vec![]);
    cancel["data"]["outcome"] = "canceled".into();
    view.durable(cancel).unwrap();
    view.durable(end(7, "aborted")).unwrap();
    assert!(view.inbox.placed().is_empty());
    handle.abort();
}

#[tokio::test]
async fn resync_replays_unseen_splices_before_settling_no_echo_claims() {
    let (_dir, svc) = service();
    let handle = attach(&svc, with_snapshot(create_route(), json!({"type":"snapshot","cursor":0,"records":[]}))).await;
    let mut events = svc.subscribe();
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let _ = svc.load_session("real").await;
    timeout(Duration::from_secs(5), async {
        while !matches!(events.recv().await.unwrap(), ServerEvent::TranscriptUpdated { .. }) {}
    }).await.unwrap();
    let live = svc.follow.lock().unwrap().as_ref().unwrap().live.clone();
    let mut view = live.lock().unwrap();
    for id in ["claimed", "echoed", "consumed", "returned", "lost"] {
        view.inbox.begin(QueuedMessage { id: id.into(), request_id: id.into(),
            text: "same text".into(), ..Default::default() }).unwrap();
        view.inbox.finish(id, Ok(Value::Null)).unwrap();
    }
    view.snapshot(&json!({"cursor":7,"projections":{"values":{"inbox":{"next-turn":[message("r", "returned")]}}},
        "records":[
            {"event":end(7,"error")},
            {"event":splice(1,0,vec![message("c", "consumed")])},
            {"event":splice(2,1,vec![])},
            {"event":end(3,"blocked")},
            {"event":splice(4,0,vec![message("a", "claimed"),message("b", "returned")])},
            {"event":splice(5,2,vec![])},
            {"event":{"seq":6,"type":"user/message","data":message("e", "echoed")}}
        ]})).unwrap();
    let rows = view.inbox.placed();
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0].request_id, "claimed");
    assert_eq!(rows[0].failure_seq, Some(7));
    assert_eq!(rows[1].id, "r");
    assert!(!rows[1].failed);
    assert_eq!(rows[2].request_id, "lost");
    assert!(rows[2].failed);
    handle.abort();
}

#[tokio::test]
async fn rewind_pending_removes_only_the_steering_suffix_in_host_order() {
    let (_dir, svc) = service();
    let removed = Arc::new(Mutex::new(Vec::new()));
    let log = removed.clone();
    let app = create_route().route("/api/session/updateQueue", post(move |Json(req): Json<Value>| {
        let log = log.clone();
        async move {
            let edit = &req["payload"]["args"]["request"];
            assert_eq!(edit["action"]["kind"], "remove");
            log.lock().unwrap().push(edit["itemId"].clone());
            response(&req, json!({"ok":true}))
        }
    }));
    let snapshot = json!({"type":"snapshot","cursor":0,"records":[],"projections":{"values":{
        "inbox":{"next-turn":[message("queued","q")],"next-step":[
            message("earlier","a"),message("target","b"),message("later","c")
        ]}}}});
    let handle = attach(&svc, with_snapshot(app, snapshot)).await;
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let _ = svc.load_session("real").await;
    let live = svc.session_watch("real").unwrap();
    assert!(host::wait_for_follow(&live, tokio::time::Instant::now() + Duration::from_secs(5), |v| v.ready).await.unwrap());
    let retract = |id: &str| svc.dispatch("sessions/retractSteering", json!({"sessionId":"real","id":id}));
    assert!(retract("queued").await.is_err());
    assert_eq!(retract("target").await.unwrap()["complete"], true);
    assert_eq!(*removed.lock().unwrap(), ["target", "later"]);
    handle.abort();
}

#[tokio::test]
async fn queue_operations_use_host_item_id_and_never_edit_before_splice() {
    let (_dir, svc) = service();
    let app = create_route().route("/api/session/updateQueue", post(|Json(req): Json<Value>| async move {
        let edit = &req["payload"]["args"]["request"];
        assert_eq!(edit["itemId"], "item");
        assert_eq!(edit["sessionId"], "real");
        if edit["action"]["kind"] == "steer" {
            response(&req, json!({"ok":false,"error":{"code":"session/steer-unavailable","message":"ended"}}))
        } else {
            assert_eq!(edit["action"], json!({"kind":"edit","content":[{"type":"text","text":"new"}]}));
            response(&req, json!({"ok":true}))
        }
    }));
    let mut note = message("note", "source");
    note["source"]["kind"] = "goal".into();
    let snapshot = json!({"type":"snapshot","records":[],"cursor":0,"projections":{"values":{
        "inbox":{"next-turn":[note,message("item","rpc")]}}}});
    let handle = attach(&svc, with_snapshot(app, snapshot)).await;
    let mut events = svc.subscribe();
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    let _ = svc.load_session("real").await;
    timeout(Duration::from_secs(5), async {
        while !matches!(events.recv().await.unwrap(), ServerEvent::TranscriptUpdated { .. }) {}
    }).await.unwrap();
    let err = svc.update_host_queue(json!({"sessionId":"real","op":"steer","id":"item"})).await.unwrap_err();
    assert!(err.to_string().contains("session/steer-unavailable"));
    let queue = svc.update_host_queue(json!({"sessionId":"real","op":"edit","id":"item","text":"new"})).await.unwrap();
    assert_eq!(queue.as_array().unwrap().len(), 1);
    assert_eq!(queue[0]["text"], "hello");
    assert_eq!(queue[0]["requestId"], "rpc");
    handle.abort();
}

#[tokio::test]
async fn interrupt_waits_for_end_after_accepted_cancel_and_steers_only_on_failure() {
    for accepted in [true, false] {
        let (_dir, svc) = service();
        let canceled = Arc::new(tokio::sync::Notify::new());
        let signal = canceled.clone();
        let release = Arc::new(tokio::sync::Notify::new());
        let finish = release.clone();
        let app = create_route().route("/api/remote.mux", get(move |ws: WebSocketUpgrade| async move {
            ws.on_upgrade(move |socket| async move {
                let snapshot = json!({"type":"snapshot","cursor":1,"records":[{"event":{"seq":1,"type":"turn/start"}}]});
                let (mut socket, stream) = snapshot_socket(socket, snapshot).await;
                if accepted {
                    finish.notified().await;
                    socket.send(Message::Text(json!({"streamId":stream,"type":"item","value":{
                        "type":"event","event":end(2,"aborted")}}).to_string().into())).await.unwrap();
                }
                while let Some(Ok(Message::Text(_)))=socket.recv().await {}
            })
        })).route("/api/session/cancel", post(move |Json(req): Json<Value>| async move {
            signal.notify_one();
            if accepted {
                response(&req, json!({"ok":true,"value":{"accepted":true}}))
            } else {
                response(&req, json!({"ok":false,"error":{"code":"cancel-failed","message":"still running"}}))
            }
        })).route("/api/session/prompt", post(move |Json(req): Json<Value>| async move {
            let prompt = &req["payload"]["args"]["request"];
            assert_eq!(prompt["mode"], if accepted { "queue" } else { "steer" });
            response(&req, json!({"ok":true}))
        }));
        let handle = attach(&svc, app).await;
        let mut events = svc.subscribe();
        svc.create_session(json!({"backend":"dsh"})).await.unwrap();
        let _ = svc.load_session("real").await;
        timeout(Duration::from_secs(5), async {
            while !matches!(events.recv().await.unwrap(), ServerEvent::TranscriptUpdated { .. }) {}
        }).await.unwrap();
        let send = svc.prompt_session(json!({"sessionId":"real","mode":"interrupt","text":"next"}));
        tokio::pin!(send);
        if accepted {
            tokio::select! {
                _ = canceled.notified() => {},
                early = &mut send => panic!("prompt completed before cancel: {early:?}"),
            }
            assert!(timeout(Duration::from_millis(100), &mut send).await.is_err());
            release.notify_one();
        }
        let tr = timeout(Duration::from_secs(5), send).await.unwrap().unwrap();
        assert_eq!(tr["running"], !accepted);
        if !accepted {
            assert_eq!(tr["queue"][0]["mode"], "steer");
            assert!(tr["turnError"].as_str().unwrap().contains("cancel-failed"));
        }
        handle.abort();
    }
}

#[tokio::test]
async fn subagent_follow_and_prompt_are_child_only() {
    let (_dir, svc) = service();
    let sent = Arc::new(AtomicBool::new(false));
    let called = sent.clone();
    let app = Router::new().route("/api/remote.mux", get(|ws: WebSocketUpgrade| async move {
        ws.on_upgrade(|mut socket| async move {
            for endpoint in ["$events", "session/follow"] {
                let Message::Text(open) = socket.recv().await.unwrap().unwrap() else {panic!()};
                let open: Value = serde_json::from_str(&open).unwrap();
                assert_eq!(open["endpoint"], endpoint);
                let value = if endpoint == "$events" {
                    json!({"type":"ready","clientId":"test"})
                } else {
                    let address = &open["payload"]["args"]["request"]["address"];
                    assert_eq!(address["kind"], "subagent");
                    assert_eq!(address["childSessionId"], "child");
                    assert_eq!(address["mode"], "unknown");
                    json!({"type":"snapshot","header":{"id":"child","origin":"subagent","parentSession":"direct"},
                        "cursor":1,"records":[{"event":{"seq":1,"type":"user/message","data":{"source":{"kind":"user"},
                        "content":[{"type":"text","text":"history"}]}}}]})
                };
                socket.send(Message::Text(json!({"type":"item","streamId":open["streamId"],"value":value}).to_string().into())).await.unwrap();
            }
            while let Some(Ok(Message::Text(_))) = socket.recv().await {}
        })
    })).route("/api/subagents/selectModelByUser", post(|Json(req): Json<Value>| async move {
        assert_eq!(req["payload"]["args"]["request"], json!({"childSessionId":"child","provider":"p","model":"m","reasoningEffort":"high"}));
        response(&req, json!({"ok":true,"value":{"selected":{"provider":"p","model":"m","reasoningEffort":"high"}}}))
    })).route("/api/subagents/prompt", post(move |Json(req): Json<Value>| async move {
        let request = &req["payload"]["args"]["request"];
        assert_eq!(request, &json!({"requestId":"request","childSessionId":"child","delivery":"queue",
            "content":[{"type":"text","text":"continue"}]}));
        assert!(!called.swap(true, Ordering::SeqCst));
        response(&req, json!({"ok":true,"value":{"messageId":"inbox"}}))
    }));
    let handle = attach(&svc, app).await;
    let mut p = json!({"parentSessionId":"direct","childSessionId":"child","text":"continue","requestId":"request"});
    for _ in 0..2 {
        let tr = svc.dispatch("subagents/get", p.clone()).await.unwrap();
        assert_eq!(tr["sessionId"], "child");
        assert_eq!(tr["items"][0]["text"], "history");
    }
    let prior = svc.settings().default_effort;
    let pick = json!({"parentSessionId":"direct","childSessionId":"child","provider":"p","model":"m","reasoningEffort":"high"});
    let selected = svc.dispatch("subagents/selectModel",pick).await.unwrap();
    assert_eq!(selected["reasoningEffort"],"high");
    assert_eq!(svc.dispatch("subagents/get",p.clone()).await.unwrap()["effort"],"high");
    assert_eq!(svc.settings().default_effort,prior);
    p["parentSessionId"] = json!("wrong");
    assert!(svc.dispatch("subagents/prompt", p.clone()).await.unwrap_err().to_string().contains("unauthorized"));
    assert!(!sent.load(Ordering::SeqCst));
    p["parentSessionId"] = json!("direct");
    let tr = svc.dispatch("subagents/prompt", p.clone()).await.unwrap();
    assert_eq!(tr["sessionId"], "child");
    assert!(sent.load(Ordering::SeqCst));
    svc.dispatch("subagents/close", p).await.unwrap();
    assert!(svc.subagent_watches.lock().unwrap().is_empty());
    assert!(svc.follow.lock().unwrap().is_none());
    assert!(svc.state.lock().unwrap().local_sessions.is_empty());
    handle.abort();
}

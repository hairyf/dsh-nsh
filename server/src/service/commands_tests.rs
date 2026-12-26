use super::*;
use axum::{
    Json, Router,
    routing::{get, post},
};

async fn fixture() -> (
    tempfile::TempDir,
    DshNshService,
    tokio::task::JoinHandle<()>,
) {
    let dir = tempfile::tempdir().unwrap();
    let svc = DshNshService::new(dir.path().to_owned(), "nsh".into(), 4820).unwrap();
    let app = Router::new()
        .route("/", get(|| async { (axum::http::StatusCode::SEE_OTHER,[("set-cookie", "dsh-auth-test=local; Path=/")], "") }))
        .route("/api/{*method}", post(|Json(req): Json<Value>| async move {
            let args = &req["payload"]["args"];
            let reject = json!({"ok":false,"error":{"code":"rejected","message":"Host declined"}});
            let result = match req["method"].as_str().unwrap() {
                "account/getBalance" => json!({"ok":true,"value":{"status":"ready","secret":"hidden",
                    "value":[{"currency":"CNY","balance":".1234567890123456789","key":"hidden"}],"bonusWallets":[]}}),
                "sessionFeedback/record" => json!({"ok":true,"value":{"ok":true,"value":{
                    "recorded":*args == json!({"request":{"sessionId":"s","text":"received"}})}}}),
                "session/create" => json!({"ok":true,"value":{"sessionId":"s"}}),
                "session/selectModel" => match args["request"]["model"].as_str().unwrap() {
                    "choice" => {
                        assert_eq!(*args, json!({"request":{
                            "sessionId":"s","provider":"p","model":"choice","reasoningEffort":"high"
                        }}));
                        json!({"ok":true,"value":{
                            "selected":{"provider":"canonical","model":"actual","reasoningEffort":"medium"},
                            "defaultSave":{"status":"failed","code":"readonly"}
                        }})
                    }
                    "old" => {
                        assert_eq!(*args,json!({"request":{"sessionId":"s","provider":"p","model":"old"}}));
                        json!({"ok":true,"value":{}})
                    }
                    _ => reject,
                },
                "agentPresets/select" => {
                    if *args == json!({"agentId":"s","agentPreset":"blank"}) {
                        json!({"ok":true,"value":"accepted"})
                    } else {
                        reject
                    }
                }
                "commands/execute" => {
                    let line = args["line"].as_str().unwrap();
                    assert_eq!(*args,json!({"agentId":"s","line":line,"submittedAttachments":[]}));
                    let result = match line {
                        "/permission danger-full-access" | "/permission auto" | "/plan" | "/plan off" | "/compact" => json!({"kind":"success","text":line}),
                        "/permission bad" => json!({"kind":"error","text":"permission denied"}),
                        _ => Value::Null,
                    };
                    json!({"ok":true,"value":{"commandId":"cmd","result":result}})
                }
                _ => reject,
            };
            Json(json!({"type":"server-response","rpcId":req["rpcId"],"result":result}))
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    *svc.connection.write().await = Some(
        DshConnection::connect(&format!("http://{addr}"), "test", true)
            .await
            .unwrap(),
    );
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    (dir, svc, handle)
}

#[tokio::test]
async fn setup_acknowledgements_survive_restarts_and_stop_on_failure() {
    let (_dir,svc,handle)=fixture().await;
    svc.create_session(json!({"backend":"dsh","setup":{"preset":"blank","permission":"bad","model":{"provider":"p","model":"old"}}})).await.unwrap();
    let result=svc.prompt_session(json!({"sessionId":"s","text":"must not be sent"})).await.unwrap_err();
    assert!(result.to_string().contains("permission denied"));
    let restored=svc.store.load().unwrap();
    let owed=&restored.owed_setups["s"];
    assert!(owed.preset.is_none());
    assert_eq!(owed.permission.as_deref(), Some("bad"));
    assert!(owed.model.is_some());
    svc.set_permission(json!({"sessionId":"s","permission":"auto"})).await.unwrap();
    svc.apply_owed_setup("s").await.unwrap();
    assert!(svc.store.load().unwrap().owed_setups.is_empty());
    handle.abort();
}

#[tokio::test]
async fn full_access_is_acknowledged_before_the_first_turn() {
    let (_dir,svc,handle)=fixture().await;
    svc.create_session(json!({"backend":"dsh","setup":{"permission":"danger-full-access"}})).await.unwrap();
    svc.apply_owed_setup("s").await.unwrap();
    assert_eq!(svc.session_summary("s").unwrap().permission,"danger-full-access");
    assert!(svc.store.load().unwrap().owed_setups.is_empty());
    handle.abort();
}

#[tokio::test]
async fn accepted_model_is_distinct_from_saving_the_default() {
    let (_dir, svc, handle) = fixture().await;
    let default = svc.settings().default_model;
    let selected = svc
        .select_model(json!({
            "sessionId":"s","provider":"p","model":"choice","reasoningEffort":"high"
        }))
        .await
        .unwrap();
    assert_eq!(selected["provider"], "canonical");
    assert_eq!(selected["model"], "actual");
    assert_eq!(selected["reasoningEffort"], "medium");
    assert_eq!(
        selected["defaultSave"],
        json!({"status":"failed","code":"readonly"})
    );
    assert_eq!(svc.settings().default_model, default);
    assert_eq!(
        svc.session_summary("s").unwrap().model.as_deref(),
        Some("actual")
    );
    assert!(
        svc.select_model(json!({"sessionId":"s","model":"old"}))
            .await
            .is_err()
    );
    let err = svc
        .select_model(json!({"sessionId":"s","provider":"p","model":"no"}))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("Host declined"));
    assert_eq!(svc.reducers.lock().unwrap()["s"].state.model, "actual");
    let old = svc
        .select_model(json!({"sessionId":"s","provider":"p","model":"old"}))
        .await
        .unwrap();
    assert_eq!(old["model"], "old");
    assert!(old["defaultSave"].is_null() && old["reasoningEffort"].is_null());
    assert_eq!(svc.session_summary("s").unwrap().effort, None);
    assert_eq!(svc.settings().default_model, default);
    handle.abort();
}

#[tokio::test]
async fn host_command_acknowledgement_controls_session_changes() {
    let (_dir, svc, handle) = fixture().await;
    let defaults = svc.settings();
    let sid = json!({"sessionId":"s"});
    let p = svc
        .set_preset(json!({"sessionId":"s","preset":"blank"}))
        .await
        .unwrap();
    assert_eq!(p["preset"], "accepted");
    assert!(
        svc.set_preset(json!({"sessionId":"s","preset":"no"}))
            .await
            .is_err()
    );
    let p = svc
        .set_permission(json!({"sessionId":"s","permission":"auto"}))
        .await
        .unwrap();
    assert_eq!(p["text"], "/permission auto");
    let err = svc
        .set_permission(json!({"sessionId":"s","permission":"bad"}))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("permission denied"));
    assert!(
        svc.set_permission(json!({"sessionId":"s","permission":"malformed"}))
            .await
            .is_err()
    );
    let session = svc.session_summary("s").unwrap();
    assert_eq!(session.preset, "accepted");
    assert_eq!(session.permission, "auto");
    assert_eq!(svc.settings().default_preset, defaults.default_preset);
    assert_eq!(
        svc.settings().default_permission,
        defaults.default_permission
    );
    for (active, line) in [(true, "/plan"), (false, "/plan off")] {
        let result = svc
            .set_plan_mode(json!({"sessionId":"s","active":active}))
            .await
            .unwrap();
        assert_eq!(result["text"], line);
        assert_eq!(svc.reducers.lock().unwrap()["s"].state.plan_mode, active);
    }
    svc.reducers
        .lock()
        .unwrap()
        .get_mut("s")
        .unwrap()
        .state
        .context
        .total_tokens = 9642;
    let result = svc.compact_session(sid.clone()).await.unwrap();
    assert_eq!(result["commandId"], "cmd");
    assert_eq!(result["text"], "/compact");
    *svc.connection.write().await = None;
    assert!(svc.compact_session(sid).await.is_err());
    assert_eq!(
        svc.reducers.lock().unwrap()["s"].state.context.total_tokens,
        9642
    );
    handle.abort();
}

#[tokio::test]
async fn clear_is_a_view_boundary_and_keeps_the_full_reducer() {
    let (_dir, svc, handle) = fixture().await;
    svc.create_session(json!({})).await.unwrap();
    let sid = "s";
    svc.state.lock().unwrap().local_sessions[0].backend = "legacy".into();
    svc.reducers.lock().unwrap().clear();
    svc.install_host_inventory(svc.children.begin_list(), &[json!({"sessionId":sid})]).unwrap();
    assert_eq!(svc.store.load().unwrap().local_sessions[0].backend, "legacy");
    assert_eq!(svc.load_session(sid).await.unwrap()["backend"], "legacy");
    for action in ["sessions/prompt", "sessions/fork", "sessions/cancel", "sessions/selectModel"] {
        let err = svc.dispatch(action, json!({"sessionId":sid,"text":"hello"})).await.unwrap_err();
        assert_eq!(err.to_string(), "session/history-only");
    }
    handle.abort();
    let append = |seq, text| {
        svc.reducers
            .lock()
            .unwrap()
            .get_mut(sid)
            .unwrap()
            .apply_durable_event(&json!({
                "seq":seq,"type":"user/message","data":{"source":{"kind":"user"},"content":[{"type":"text","text":text}]}
            }))
            .unwrap();
    };
    append(1, "before");
    svc.clear_session(json!({"sessionId":sid})).unwrap();
    assert_eq!(svc.load_session(sid).await.unwrap()["items"], json!([]));
    append(2, "after");
    let tr = svc.load_session(sid).await.unwrap();
    assert_eq!(tr["items"].as_array().unwrap().len(), 1);
    assert_eq!(tr["items"][0]["text"], "after");
    assert_eq!(tr["cursor"], 2);
    assert_eq!(svc.reducers.lock().unwrap()[sid].state.items.len(), 2);
}
#[tokio::test]
async fn wallet_projection_and_feedback_receipt() {
    let (_dir, svc, handle) = fixture().await;
    let wallet = svc.dispatch("account/getBalance", json!({"locale":"en","timezoneOffsetSeconds":0})).await.unwrap();
    assert_eq!(wallet,json!({"status":"ready","value":[{"currency":"CNY","balance":".1234567890123456789"}],"bonusWallets":[]}));
    for text in ["   ", "private rejected remark"] {
        let err = svc.dispatch("sessions/recordFeedback", json!({"sessionId":"s","text":text})).await.unwrap_err();
        assert!(!err.to_string().contains("private"));
    }
    assert_eq!(svc.dispatch("sessions/recordFeedback", json!({"sessionId":"s","text":" received "})).await.unwrap(), json!({"recorded":true}));
    handle.abort();
}

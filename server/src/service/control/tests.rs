use super::*;
use axum::{
    Json, Router,
    routing::{get, post},
};

#[test]
fn host_snapshot_and_later_records_are_authoritative() {
    let mut state = TranscriptReducer::new("s").state;
    apply_snapshot(
        &mut state,
        &json!({"projections":{"asOfSeq":7,"values":{
            "goal":{"goal":{"id":"g","revision":3,"objective":"before","phase":"active"}},
            "agentTeam":{"enabled":true,"tasks":[{"id":"1","subject":"write","ownerName":"worker",
                "status":"pending","blockedBy":["2"],"writeScopeWarnings":["overlap"]}]},
            "todos":[{"content":"test","status":"in_progress"}]
        }},"records":[
            {"event":{"seq":9,"type":"goal/change","data":{"goal":{"id":"g","revision":5,"objective":"after","phase":"paused"},"updatedAt":123}}},
            {"event":{"seq":8,"type":"goal/change","data":{"goal":{"id":"g","revision":4,"objective":"after","phase":"active"}}}},
            {"event":{"seq":7,"type":"todo/write","data":{"todos":[]}}}
        ]}),
    );
    assert!(state.goal.active && state.goal.paused);
    assert_eq!(state.goal.revision, Some(5));
    assert_eq!(state.goal.updated_at, 123);
    assert_eq!(state.todos[0].title, "test");
    assert!(state.team.enabled);
    assert_eq!(state.team.tasks[0].assignee.as_deref(), Some("worker"));
    assert_eq!(
        state.team.tasks[0].conflict_warning.as_deref(),
        Some("overlap")
    );
    apply_event(
        &mut state,
        &json!({"type":"team/mode","data":{"enabled":false}}),
    );
    assert!(!state.team.enabled);
    assert_eq!(state.team.tasks.len(), 1);
    apply_event(
        &mut state,
        &json!({"type":"team/task","data":{"teamId":"s","version":2,"task":{"id":"1","status":"deleted"}}}),
    );
    assert!(state.team.tasks.is_empty());
    apply_event(
        &mut state,
        &json!({"type":"goal/change","data":{"operation":"clear","cleared":{"id":"g","revision":6}}}),
    );
    assert!(state.goal.id.is_none() && !state.goal.active);
}

#[test]
fn activation_applies_only_to_the_matching_live_goal_revision() {
    let mut state = TranscriptReducer::new("s").state;
    apply_event(
        &mut state,
        &json!({"type":"goal/change","data":{"goal":{
        "id":"g","revision":5,"objective":"run","phase":"active"}}}),
    );
    let change = |sid: &str, id: &str, revision: u64, activation: &str| {
        json!({
            "type":"emit","event":"goal/activation-changed","args":[{
                "sessionId":sid,"goal":{"id":id,"revision":revision,"activation":activation}}]
        })
    };
    assert!(host_event(&mut state, &change("s", "g", 5, "disarmed")));
    assert!(state.goal.paused);
    for bad in [
        change("other", "g", 5, "armed"),
        change("s", "other", 5, "armed"),
        change("s", "g", 4, "armed"),
        change("s", "g", 6, "armed"),
        change("s", "g", 5, "unknown"),
    ] {
        assert!(!host_event(&mut state, &bad));
        assert!(state.goal.paused);
    }
    assert!(host_event(&mut state, &change("s", "g", 5, "armed")));
    assert!(!state.goal.paused);
    state.goal.phase = "blocked".into();
    state.goal.paused = true;
    assert!(!host_event(&mut state, &change("s", "g", 5, "armed")));
    assert!(state.goal.paused);
}

#[test]
fn timeline_retains_other_trees_and_measures_weighted_groups() {
    let mut state = TranscriptReducer::new("s").state;
    apply_snapshot(
        &mut state,
        &json!({"projections":{"values":{"timeline":{
            "activeTreeId":"a","trees":[{"id":"a","title":"A","tasks":[
                {"id":"g","title":"G","status":"pending","timeShare":3,"done":[0,1]},
                {"id":"t","parent":"g","title":"T","status":"active","timeShare":1,"done":[1,2],"priority":"P3"},
                {"id":"d","title":"D","status":"done","timeShare":1,"done":[1,1]},
                {"id":"r","title":"R","status":"retired","timeShare":1000,"done":[0,1]}
            ]},{"id":"b","title":"B","tasks":[]}]
        }}}}),
    );
    assert_eq!(state.timeline.progress_percent, 62);
    assert_eq!(state.timeline.tasks[0].status, "active");
    assert_eq!(state.timeline.tasks[1].priority, Some(3));
    assert_eq!(state.timeline.tasks.len(), 3);
    let event = |kind: &str, data: Value| json!({"type":format!("plugin:timeline/{kind}"),"ignorable":true,"data":data});
    apply_event(
        &mut state,
        &event(
            "priority",
            json!({"version":1,"sessionId":"s","treeId":"a","taskId":"t","priority":null}),
        ),
    );
    assert_eq!(state.timeline.tasks[1].priority, None);
    apply_event(
        &mut state,
        &event(
            "remove",
            json!({"version":1,"sessionId":"other","treeId":"a"}),
        ),
    );
    assert_eq!(state.timeline.plan_title, "A");
    apply_event(
        &mut state,
        &event("remove", json!({"version":1,"sessionId":"s","treeId":"a"})),
    );
    assert_eq!(state.timeline.plan_title, "B");
    apply_event(
        &mut state,
        &event(
            "import",
            json!({"version":1,"sessionId":"s","callId":"c","prepared":true,
        "tree":{"id":"new","title":"New","tasks":[]}}),
        ),
    );
    assert_eq!(state.timeline.plan_title, "B");
    apply_event(
        &mut state,
        &event(
            "import-ready",
            json!({"version":1,"sessionId":"s","callId":"c"}),
        ),
    );
    assert_eq!(state.timeline.plan_title, "New");
}

#[tokio::test]
async fn host_controls_send_exact_payloads_and_do_not_retry_or_simulate_writes() {
    let calls = Arc::new(Mutex::new(Vec::new()));
    let log = calls.clone();
    let handler = move |Json(req): Json<Value>| {
        let log = log.clone();
        async move {
            let method = req["method"].as_str().unwrap();
            let args = if method == "edit" {
                &req["payload"]
            } else {
                &req["payload"]["args"]
            };
            log.lock().unwrap().push(json!([method, args]));
            let value = match method {
                "session/create" => json!({"sessionId":"s"}),
                "goals/get" | "agentTeams/setEnabled" => Value::Null,
                "settings/describe" => {
                    json!({"namespaces":[{"ns":"agent-team","revision":4,"value":{"defaultEnabled":false}}]})
                }
                "settings/mutate" => json!({"value":{"defaultEnabled":true}}),
                "goals/create" => json!({"ref":{"id":"g","revision":1}}),
                "goals/edit" => json!({"id":"g","revision":2,"objective":"next","phase":"active"}),
                "edit" if args["action"] == "priority" => json!({"action":"priority"}),
                "edit" if args["action"] == "control" => {
                    json!({"action":"control","dispatch":false,"context":null,
                    "annotation":{"id":"existing","text":"already pending","reply":null}})
                }
                _ => {
                    return Json(
                        json!({"type":"server-response","rpcId":req["rpcId"],"result":{"ok":false,
                    "error":{"code":"rejected","message":"stale request"}}}),
                    );
                }
            };
            Json(
                json!({"type":"server-response","rpcId":req["rpcId"],"result":{"ok":true,"value":value}}),
            )
        }
    };
    let app = Router::new()
        .route(
            "/",
            get(|| async {
                (
                    axum::http::StatusCode::SEE_OTHER,
                    [("set-cookie", "dsh-auth-test=local; Path=/")],
                    "",
                )
            }),
        )
        .route("/api/{*method}", post(handler.clone()))
        .route("/timeline/edit", post(handler));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let dir = tempfile::tempdir().unwrap();
    let svc = DshNshService::new(dir.path().to_owned(), "nsh".into(), 4820).unwrap();
    *svc.connection.write().await = Some(DshConnection::connect(&url, "test", true).await.unwrap());
    svc.create_session(json!({"backend":"dsh"})).await.unwrap();
    calls.lock().unwrap().clear();
    let goal = |params| svc.dispatch("goal/set", params);
    assert_eq!(
        goal(json!({"sessionId":"s","active":true,"paused":false,"objective":" start "}))
            .await
            .unwrap()["ref"]["id"],
        "g"
    );
    let reference = json!({"id":"g","revision":1});
    assert_eq!(
        goal(json!({"sessionId":"s","ref":reference,"objective":"next"}))
            .await
            .unwrap()["revision"],
        2
    );
    assert!(
        goal(json!({"sessionId":"s","ref":reference,"paused":true}))
            .await
            .unwrap_err()
            .to_string()
            .contains("stale request")
    );
    assert!(
        svc.dispatch("todos/set", json!({"sessionId":"s","todos":[]}))
            .await
            .is_err()
    );
    assert_eq!(
        svc.dispatch("team/update", json!({"sessionId":"s","enabled":true}))
            .await
            .unwrap(),
        json!({"ok":true,"defaultSaved":true})
    );
    let edit = |params| svc.dispatch("timeline/edit", params);
    edit(json!({"sessionId":"s","action":"priority","tree":"a","taskId":"t","priority":0}))
        .await
        .unwrap();
    assert!(
        edit(json!({"sessionId":"s","action":"remove","tree":"a"}))
            .await
            .unwrap_err()
            .to_string()
            .contains("rejected")
    );
    assert_eq!(
        edit(json!({"sessionId":"s","action":"pause","tree":"a"}))
            .await
            .unwrap()["dispatch"],
        false
    );
    let seen = calls.lock().unwrap();
    assert_eq!(seen.len(), 10);
    assert_eq!(seen[0], json!(["goals/get",{"agentId":"s"}]));
    assert_eq!(
        seen[1],
        json!(["goals/create",{"agentId":"s","request":{"objective":"start"}}])
    );
    assert_eq!(
        seen[2],
        json!(["goals/edit",{"agentId":"s","ref":reference,"request":{"objective":"next"}}])
    );
    assert_eq!(
        seen[3],
        json!(["goals/pause",{"agentId":"s","ref":reference}])
    );
    assert_eq!(
        seen[4],
        json!(["agentTeams/setEnabled",{"agentId":"s","enabled":true}])
    );
    assert_eq!(
        seen[6],
        json!(["settings/mutate",{"ns":"agent-team","expectedRevision":4,
            "ops":[{"op":"set","path":["defaultEnabled"],"value":true}]}])
    );
    assert_eq!(
        seen[7],
        json!(["edit",{"sessionId":"s","action":"priority","tree":"a","task":"t","priority":"P0"}])
    );
    assert_eq!(
        seen[8],
        json!(["edit",{"sessionId":"s","action":"remove","tree":"a"}])
    );
    assert_eq!(seen[9][1]["target"], json!({"kind":"tree","tree":"a"}));
    assert_eq!(seen[9][1]["intent"], "pause");
    assert!(
        svc.reducers
            .lock()
            .unwrap()
            .values()
            .all(|r| !r.state.goal.active && !r.state.team.enabled && !r.state.timeline.paused)
    );
    handle.abort();
}

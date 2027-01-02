use super::*;
use crate::service::{
    control::{apply_event, apply_snapshot},
    host_tests::{attach, create_route, response, service},
};
use axum::{Json, routing::post};

#[test]
fn timeline_retains_other_trees_and_measures_weighted_groups() {
    let mut reducer = TranscriptReducer::new("s");
    reducer
        .apply_durable_event(&json!({"seq":1,"type":"plugin:timeline/update",
        "data":{"title":"Legacy","tasks":[{"title":"Task","status":"done"}]}}))
        .unwrap();
    reducer
        .apply_durable_event(&json!({"seq":2,"type":"plugin:timeline/tree",
        "data":{"sessionId":"other","title":"Foreign","tasks":[]}}))
        .unwrap();
    let mut state = reducer.state;
    assert_eq!(state.timeline.plan_title, "Legacy");
    assert_eq!(state.timeline.progress_percent, 100);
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
async fn edits_send_exact_payloads_and_do_not_retry_or_simulate_writes() -> Result<()> {
    let (_dir, svc) = service();
    let calls = Arc::new(Mutex::new(Vec::new()));
    let log = calls.clone();
    let app = create_route().route("/timeline/edit", post(move |Json(req): Json<Value>| {
        let log = log.clone();
        async move {
            assert_eq!(req["type"], "client-request");
            assert_eq!(req["method"], "edit");
            let args = &req["payload"];
            log.lock().unwrap().push(args.clone());
            let value = match args["action"].as_str() {
                Some("priority") => json!({"action":"priority"}),
                Some("control") => json!({"action":"control","dispatch":false,"context":null,
                    "annotation":{"id":"existing","text":"already pending","reply":null}}),
                _ => return response(&req, json!({"ok":false,"error":{"code":"rejected","message":"stale request"}})),
            };
            response(&req, json!({"ok":true,"value":value}))
        }
    }));
    let handle = attach(&svc, app).await;
    svc.create_session(json!({"backend":"dsh"})).await?;
    let edit = |params| svc.dispatch("timeline/edit", params);
    edit(json!({"sessionId":"real","action":"priority","tree":"a","taskId":"t","priority":0}))
        .await
        .unwrap();
    assert!(
        edit(json!({"sessionId":"real","action":"remove","tree":"a"}))
            .await
            .unwrap_err()
            .to_string()
            .contains("rejected")
    );
    assert_eq!(
        edit(json!({"sessionId":"real","action":"pause","tree":"a"}))
            .await
            .unwrap()["dispatch"],
        false
    );
    let seen = calls.lock().unwrap();
    assert_eq!(seen.len(), 3);
    assert_eq!(
        seen[0],
        json!({"sessionId":"real","action":"priority","tree":"a","task":"t","priority":"P0"})
    );
    assert_eq!(
        seen[1],
        json!({"sessionId":"real","action":"remove","tree":"a"})
    );
    assert_eq!(seen[2]["target"], json!({"kind":"tree","tree":"a"}));
    assert_eq!(seen[2]["intent"], "pause");
    assert!(
        svc.reducers
            .lock()
            .unwrap()
            .values()
            .all(|r| !r.state.timeline.paused)
    );
    handle.abort();
    Ok(())
}

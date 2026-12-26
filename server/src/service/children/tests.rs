use super::*;
use serde_json::json;

fn child(id: &str, parent: &str, updated: u64, values: Value) -> Value {
    json!({"sessionId":id,"origin":"subagent","parentSessionId":parent,
        "updatedAt":updated,"agentAvailable":true,"projections":{"values":values}})
}

fn load(index: &ChildIndex, rows: &[Value]) {
    assert!(index.begin_list().commit(Lineage::from_rows(rows)));
}

fn nodes(index: &ChildIndex, id: &str) -> Vec<SubagentNode> {
    let mut state = TranscriptState {
        session_id: id.into(),
        ..Default::default()
    };
    index.project(&mut state);
    state.subagents
}

fn ids(index: &ChildIndex, parent: &str) -> Vec<String> {
    nodes(index, parent).into_iter().map(|n| n.id).collect()
}

#[test]
fn only_roots_are_persisted_and_admitted_as_host_writers() {
    let dir = tempfile::tempdir().unwrap();
    let svc = super::super::DshNshService::new(dir.path().to_owned(), "nsh".into(), 4820).unwrap();
    let rows = [
        json!({"sessionId":"root", "agentAvailable":true}),
        child("child", "root", 1, json!({"title":"Child"})),
        json!({"sessionId":"detached", "origin":"subagent", "agentAvailable":true}),
    ];
    svc.install_host_inventory(svc.children.begin_list(), &rows)
        .unwrap();
    assert_eq!(ids(&svc.children, "root"), ["child"]);
    assert_eq!(nodes(&svc.children, "root")[0].status, "idle");
    assert_eq!(
        *svc.active_host_sessions.lock().unwrap(),
        BTreeSet::from([String::from("root")])
    );
    let sessions = svc.store.load().unwrap().local_sessions;
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].id, "root");
    assert!(svc.session_summary("child").is_err());
    // A malformed replacement must not expose a half-decoded lineage.
    assert!(
        svc.install_host_inventory(svc.children.begin_list(), &[json!({})])
            .is_err()
    );
    assert_eq!(ids(&svc.children, "root"), ["child"]);
}

#[test]
fn catalog_precedes_unlisted_children_and_nests_in_depth_first_order() {
    let index = ChildIndex::default();
    let mut live = child("live", "root", 8, json!({"title":" Live "}));
    live["running"] = json!(true);
    load(
        &index,
        &[
            json!({"sessionId":"root","projections":{"values":{"subagentCatalog":[
                {"id":"review","label":" Review ","name":" reviewer ","createdAt":11},
                {"id":"external","mode":"external"}, {"id":"review","label":"second"},
                {"id":"missing","label":"Missing"}, {"id":""}, null
            ]}}}),
            child(
                "review",
                "root",
                10,
                json!({
                    "subagent":{"mode":"continuable","label":"ignored"}, "title":" Own title ",
                    "subagentTiming":{"settledMs":100,"active":{"since":10,"through":25},"lastTurnCompleted":true},
                    "tokenUsage":{"uncachedInputTokens":3,"cacheReadTokens":4,"cacheWriteTokens":6,"outputTokens":8},
                    "modelSelection":{"next":{"model":"next"},"lastUsed":{"model":"old"}},
                    "subagentCatalog":[{"id":"nested","mode":"one-shot"}]
                }),
            ),
            child(
                "nested",
                "review",
                20,
                json!({
                    "subagent":{"label":"Nested"},"subagentTiming":{"lastTurnCompleted":false},
                    "subagentCatalog":[{"id":"root"}],"modelSelection":{"lastUsed":{"model":"last"}}
                }),
            ),
            live,
            child("older", "root", 1, json!({})),
            json!({"sessionId":"fork","origin":"fork","parentSessionId":"root","running":true}),
            json!({"sessionId":"orphan","origin":"subagent","running":true}),
        ],
    );
    assert_eq!(
        ids(&index, "root"),
        ["review", "nested", "external", "missing", "older", "live"]
    );
    let rows = nodes(&index, "root");
    assert_eq!(
        rows.iter().map(|n| n.status.as_str()).collect::<Vec<_>>(),
        ["completed", "failed", "idle", "idle", "idle", "running"]
    );
    let first = &rows[0];
    assert_eq!(first.name.as_deref(), Some("reviewer"));
    assert_eq!(first.created_at, Some(11));
    assert_eq!(first.elapsed_ms, Some(115));
    assert_eq!(first.tokens, 21);
    assert_eq!(first.mode, "continuable");
    assert_eq!(first.model, "next");
    assert_eq!(first.role, "Review");
    assert_eq!(first.summary, "Own title");
    assert_eq!(rows[1].parent_id.as_deref(), Some("review"));
    assert_eq!(rows[1].model, "last");
    assert_eq!(rows[1].mode, "one-shot");
    assert_eq!(rows[1].role, "Nested");
    assert_eq!(rows[5].role, "Live");
    assert!(rows[5].summary.is_empty());
}

#[test]
fn new_inventory_reparents_and_drops_removed_rows_without_reclassifying_forks() {
    let index = ChildIndex::default();
    load(
        &index,
        &[
            child("a", "root", 2, json!({})),
            child("b", "root", 1, json!({})),
        ],
    );
    assert_eq!(ids(&index, "root"), ["b", "a"]);
    load(
        &index,
        &[
            json!({"sessionId":"root","projections":{"values":{"subagentCatalog":[{"id":"a"},{"id":"fork"}]}}}),
            json!({"sessionId":"fork","parentSessionId":"root"}),
            child("a", "other", 3, json!({})),
        ],
    );
    assert!(nodes(&index, "root").is_empty());
    assert_eq!(ids(&index, "other"), ["a"]);
    let old = index.clone();
    index.clear();
    old.catalog_event("root", 1, &json!({"childId":"stale"}));
    assert!(nodes(&index, "root").is_empty());
    assert!(nodes(&index, "other").is_empty());
}

#[test]
fn durable_creation_and_snapshot_hints_do_not_claim_activity() {
    let index = ChildIndex::default();
    index.catalog_event(
        "p",
        12,
        &json!({"childId":"a","label":"A","childCreatedAt":7,"name":"helper"}),
    );
    index.snapshot("p", &json!({"asOfSeq":11,"values":{"subagentCatalog":[]}}));
    index.catalog_event("p", 12, &json!({"childId":"a"}));
    let rows = nodes(&index, "p");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].status, "idle");
    assert_eq!(rows[0].created_at, Some(7));
    assert_eq!(rows[0].name.as_deref(), Some("helper"));
    index.snapshot(
        "p",
        &json!({"asOfSeq":13,"values":{"subagentCatalog":[{"id":"ext","mode":"external"}]}}),
    );
    index.snapshot(
        "p",
        &json!({"asOfSeq":14,"values":{"title":"keep catalog"}}),
    );
    assert_eq!(ids(&index, "p"), ["ext"]);
    assert!(index.host_event(
        &json!({"type":"emit","event":"api-session/added","args":[child("ext", "p", 3, json!({}))]})
    ));
    assert!(
        index.host_event(&json!({"type":"emit","event":"api-session/status","args":["ext",true]}))
    );
    assert_eq!(nodes(&index, "p")[0].status, "idle");
}

#[test]
fn mux_changes_survive_in_flight_list_and_do_not_swallow_root_events() {
    let index = ChildIndex::default();
    let follow = index.clone();
    let stale = index.begin_list();
    let current = index.begin_list();
    assert!(
        !follow.host_event(&json!({"type":"emit","event":"api-session/status","args":["p",true]}))
    );
    let row = child(
        "a",
        "p",
        0,
        json!({"subagentTiming":{"lastTurnCompleted":true}}),
    );
    assert!(follow.host_event(&json!({"type":"emit","event":"api-session/added","args":[row]})));
    assert!(
        follow.host_event(&json!({"type":"emit","event":"api-session/status","args":["a",true]}))
    );
    assert!(current.commit(Lineage::default()));
    assert!(!stale.commit(Lineage::default()));
    assert_eq!(nodes(&index, "p")[0].status, "running");
    assert!(
        follow.host_event(&json!({"type":"emit","event":"api-session/status","args":["a",false]}))
    );
    assert_eq!(nodes(&index, "p")[0].status, "idle");
    let projection = |ok| json!({"values":{"subagentTiming":{"lastTurnCompleted":ok,"lastTurnEndedAt":100}}});
    assert!(follow.settle("a", &projection(true)));
    assert_eq!(nodes(&index, "p")[0].status, "completed");
    assert!(follow.host_event(&json!({"type":"emit","event":"api-session/status","args":["a",true]})));
    assert!(!follow.settle("a", &projection(true)));
    assert_eq!(nodes(&index, "p")[0].status, "running");
    assert!(follow.host_event(&json!({"type":"emit","event":"api-session/status","args":["a",false]})));
    assert!(follow.settle("a", &projection(false)));
    assert_eq!(nodes(&index, "p")[0].status, "failed");
    assert!(follow.host_event(&json!({"type":"emit","event":"api-session/removed","args":["a"]})));
    assert!(nodes(&index, "p").is_empty());
}

#[test]
fn cycle_and_deep_chains_stop_at_the_reference_boundary() {
    let index = ChildIndex::default();
    let rows: Vec<_> = (1..=12)
        .map(|i| child(&i.to_string(), &(i - 1).to_string(), i, json!({})))
        .collect();
    load(&index, &rows);
    assert_eq!(
        ids(&index, "0"),
        ["1", "2", "3", "4", "5", "6", "7", "8", "9"]
    );
    index.catalog_event("2", 1, &json!({"childId":"0"}));
    assert_eq!(nodes(&index, "0").len(), 9);
}

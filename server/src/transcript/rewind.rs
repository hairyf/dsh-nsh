use super::TranscriptReducer;
use serde_json::Value;

pub(super) fn apply_replacement(reducer: &mut TranscriptReducer, event: &Value) -> bool {
    let Some(target) = target(event) else {
        return false;
    };
    reducer.finalize_live_item();
    reducer.reply_candidate = None;
    let state = &mut reducer.state;
    state.items.retain(|item| item.seq < target);
    reducer.hidden_rows = reducer.hidden_rows.min(state.items.len());
    state.turn_error = None;
    // Keep the durable trajectory and numbering, but only publish deliverables
    // from completed turns that precede the withdrawn prompt.
    let last_turn = state
        .turns
        .iter()
        .rev()
        .find(|trace| trace.end_seq.is_some_and(|end| end < target));
    reducer
        .declarations
        .retain(|turn, _| last_turn.is_some_and(|last| *turn <= last.turn));
    state.artifacts.clear();
    state.changes.clear();
    let changes: Vec<_> = state
        .items
        .iter()
        .flat_map(|row| &row.tools)
        .flat_map(|tool| &tool.diff)
        .cloned()
        .collect();
    for change in changes {
        reducer.upsert_change(change);
    }
    reducer.publish_declarations();
    true
}

// The first cited event is the withdrawn user prompt, including for a steer
// partway through a turn. Other surface replacements (e.g. compact) stay visible.
fn target(event: &Value) -> Option<u64> {
    if event["data"]["source"]["kind"] != "dsh-rewind"
        || event["surfaceOp"]["op"] != "replace"
        || event["data"]["id"].as_str()?.is_empty()
    {
        return None;
    }
    let marker = event["seq"].as_u64()?;
    let sources = event["sourceEventSeqs"].as_array()?;
    let first = sources.first()?.as_u64()?;
    sources
        .iter()
        .all(|value| {
            value
                .as_u64()
                .is_some_and(|seq| seq >= first && seq < marker)
        })
        .then_some(first)
}

#[test]
fn rewind_applies_to_follow_and_snapshot_and_preserves_later_messages() {
    use serde_json::json;

    let prompt = |seq| {
        json!({"type":"user/message", "seq":seq, "data":{
        "source":{"kind":"user"},"content":[{"type":"text","text":"hello"}]}})
    };
    let marker = |seq, kind: &str| {
        json!({"type":"user/message","seq":seq,
        "surfaceOp":{"op":"replace","startSeq":3,"endSeq":4},"sourceEventSeqs":[3,4],
        "data":{"id":"marker","source":{"kind":kind}}})
    };
    let mut reducer = TranscriptReducer::new("original");
    let records = vec![
        json!({"seq":1,"type":"turn/start"}),
        prompt(2),
        prompt(3),
        json!({"seq":4,"type":"assistant/message","data":{"message":{"content":"response"}}}),
        json!({"seq":5,"type":"turn/end"}),
        marker(6, "compact"),
        marker(7, "dsh-rewind"),
        prompt(8),
    ];
    for event in &records {
        reducer.apply_durable_event(event).unwrap();
        if event["seq"] == 6 {
            assert_eq!(reducer.state.items.len(), 3);
        }
    }
    let visible = |r: &TranscriptReducer| r.state.items.iter().map(|m| m.seq).collect::<Vec<_>>();
    assert_eq!(visible(&reducer), [2, 8]);
    reducer
        .apply_snapshot(&json!({"records":records,"cursor":8}))
        .unwrap();
    assert_eq!(visible(&reducer), [2, 8]);
    assert_eq!(reducer.state.cursor, 8);
}

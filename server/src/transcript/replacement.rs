use super::TranscriptReducer;
use serde_json::Value;

pub(super) fn apply_replacement(reducer: &mut TranscriptReducer, event: &Value) -> bool {
    let Some(target) = crate::inject::registry::replacement_target(event) else {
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

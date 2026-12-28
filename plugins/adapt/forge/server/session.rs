use serde_json::{Value, json};

pub(super) fn contribute<'a>(read: impl Fn(&str) -> &'a Value, selected: &mut Value) {
    const KEY: &str = "sessionWorktree";
    if let Some(summary) = summary(read(KEY)) {
        selected[KEY] = summary;
    }
}

// Exclude checkout paths and repository roots. A detached base needs only its short commit.
fn summary(value: &Value) -> Option<Value> {
    let branch = value["branch"].as_str().filter(|s| !s.is_empty())?;
    match value.get("from")? {
        Value::String(from) if !from.is_empty() => Some(json!({"branch":branch,"from":from})),
        Value::Null => {
            let commit = value["baseCommit"].as_str()?.get(..7)?;
            Some(json!({"branch":branch,"from":null,"baseCommit":commit}))
        }
        _ => None,
    }
}

#[test]
fn select_only_branch_and_base_from_both_list_shapes() {
    use crate::inject::session::projection_values;
    assert!(projection_values(&json!({"projections":{"values":{"title":"title"}}})).is_null());
    let legacy = json!({"sessionWorktree":{"branch":"dsh/topic","path":"private","repositoryRoot":"private","from":null,"baseCommit":"abcd0123456789"}});
    let current = json!({"sessionWorktree":{"branch":"dsh/now","path":"private","from":"refs/heads/main"},"unrelated":{"token":"hidden"}});
    assert_eq!(
        projection_values(&json!({"projectionValues":legacy})),
        json!({"sessionWorktree":{"branch":"dsh/topic","from":null,"baseCommit":"abcd012"}})
    );
    assert_eq!(
        projection_values(&json!({"projections":{"values":current},"projectionValues":legacy})),
        json!({"sessionWorktree":{"branch":"dsh/now","from":"refs/heads/main"}})
    );
    assert!(
        projection_values(
            &json!({"projections":{"values":{"sessionWorktree":null}},"projectionValues":legacy})
        )
        .is_null()
    );
}

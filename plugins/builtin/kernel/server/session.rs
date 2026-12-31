use serde_json::Value;

pub(super) fn contribute<'a>(read: impl Fn(&str) -> &'a Value, selected: &mut Value) {
    let selection = read("modelSelection");
    if let Some(provider) = selection["next"]["provider"]
        .as_str()
        .or_else(|| selection["lastUsed"]["provider"].as_str())
        .filter(|provider| provider.starts_with("third-kernel-"))
    {
        selected["modelProvider"] = Value::from(provider);
    }
}

#[test]
fn list_badge_uses_next_or_last_used_provider_only() {
    use crate::inject::session::projection_values;
    use serde_json::json;

    let mut values = json!({"modelSelection": {
        "next": {"provider":"third-kernel-codex", "model":"private"},
        "lastUsed": {"provider":"third-kernel-claude"}
    }});
    assert_eq!(
        projection_values(&json!({"projections":{"values":values}})),
        json!({"modelProvider":"third-kernel-codex"})
    );
    assert_eq!(
        projection_values(&json!({"blank":true, "projectionValues":values})),
        json!({"blank":true})
    );
    values["modelSelection"]["next"]["provider"] = json!("local");
    assert!(projection_values(&json!({"projectionValues":values})).is_null());
    values["modelSelection"]["next"] = Value::Null;
    assert_eq!(
        projection_values(&json!({"projectionValues":values})),
        json!({"modelProvider":"third-kernel-claude"})
    );
}

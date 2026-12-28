//! Only the list fields consumed by native adapters cross the UI bridge.
use serde_json::Value;

#[path = "forge/session.rs"]
mod forge;

pub(super) fn projection_values(row: &Value) -> Value {
    let mut selected = Value::Null;
    let read = |key: &str| {
        row["projections"]["values"]
            .get(key)
            .unwrap_or(&row["projectionValues"][key])
    };
    forge::contribute(&read, &mut selected);
    selected
}

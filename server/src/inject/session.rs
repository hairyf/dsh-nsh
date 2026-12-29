//! Only the list fields consumed by native adapters cross the UI bridge.
use serde_json::Value;

pub(crate) fn projection_values(row: &Value) -> Value {
    let mut selected = Value::Null;
    let read = |key: &str| {
        row["projections"]["values"]
            .get(key)
            .unwrap_or(&row["projectionValues"][key])
    };
    let blank = row["blank"] == true;
    super::registry::contribute(read, blank, &mut selected);
    if blank {
        selected["blank"] = Value::Bool(true);
    }
    selected
}

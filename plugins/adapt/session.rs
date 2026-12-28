//! Only the list fields consumed by native adapters cross the UI bridge.
use serde_json::Value;

#[path = "forge/session.rs"]
mod forge;
#[path = "third-kernel/session.rs"]
mod third_kernel;

pub(super) fn projection_values(row: &Value) -> Value {
    let mut selected = Value::Null;
    let read = |key: &str| {
        row["projections"]["values"]
            .get(key)
            .unwrap_or(&row["projectionValues"][key])
    };
    forge::contribute(&read, &mut selected);
    if row["blank"] == true {
        selected["blank"] = Value::Bool(true);
    } else {
        third_kernel::contribute(&read, &mut selected);
    }
    selected
}

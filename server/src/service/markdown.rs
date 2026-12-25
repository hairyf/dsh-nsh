// Port of references/nsh-longbridge-ai/src/main.rs::export. The service owns the data directory.
use anyhow::Result;
use serde::Deserialize;
use serde_json::{Value, json};
use std::path::Path;

#[derive(Deserialize)]
pub(super) struct Export {
    title: String,
    format: Option<String>,
    markdown: String,
}

pub(super) fn export(data_dir: &Path, input: Export) -> Result<Value> {
    let dir = data_dir.join("exports");
    std::fs::create_dir_all(&dir)?;
    let name: String = input
        .title
        .chars()
        .filter(|c| c.is_alphanumeric() || " -_".contains(*c))
        .take(70)
        .collect();
    let extension = input
        .format
        .as_deref()
        .filter(|f| ["md", "json", "svg", "csv"].contains(f))
        .unwrap_or("md");
    let path = dir.join(format!(
        "{}-{}.{extension}",
        if name.is_empty() { "conversation" } else { &name },
        uuid::Uuid::new_v4()
    ));
    std::fs::write(&path, input.markdown)?;
    Ok(json!({"path":path}))
}

#[test]
fn export_stays_in_data_dir_and_preserves_csv() {
    let data = tempfile::tempdir().unwrap();
    for (ext, expected) in [("csv", "csv"), ("../bad", "md")] {
        let input = Export { title: "../表格".into(), format: Some(ext.into()), markdown: "\u{feff}a,b\n".into() };
        let result = export(data.path(), input).unwrap();
        let path = Path::new(result["path"].as_str().unwrap());
        assert_eq!(path.parent().unwrap(), data.path().join("exports"));
        assert_eq!(path.extension().unwrap(), expected);
        assert_eq!(std::fs::read_to_string(path).unwrap(), "\u{feff}a,b\n");
    }
}

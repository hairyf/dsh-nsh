pub use crate::inject::registry::scan_external_mcp_imports;
use anyhow::{Result, bail};
use std::fs;
use std::path::Path;

pub fn list_instruction_files(cwd: &Path) -> Vec<(String, String, bool)> {
    let candidates = [
        ("AGENTS.md", cwd.join("AGENTS.md")),
    ];
    candidates
        .into_iter()
        .map(|(label, path)| {
            let exists = path.exists();
            (label.to_owned(), path.to_string_lossy().into_owned(), exists)
        })
        .collect()
}

pub fn read_instruction_file(cwd: &Path, filename: &str) -> Result<String> {
    validate_instruction_name(filename)?;
    let path = cwd.join(filename);
    if !path.exists() {
        return Ok(String::new());
    }
    Ok(fs::read_to_string(path)?)
}

pub fn write_instruction_file(
    cwd: &Path,
    filename: &str,
    content: &str,
    create_only: bool,
) -> Result<()> {
    validate_instruction_name(filename)?;
    let path = cwd.join(filename);
    if create_only {
        use std::io::Write;
        let mut tmp = tempfile::NamedTempFile::new_in(cwd)?;
        tmp.write_all(content.as_bytes())?;
        tmp.persist_noclobber(path)?;
        return Ok(());
    }
    crate::store::write_atomic(&path, content.as_bytes(), false)
}

fn validate_instruction_name(name: &str) -> Result<()> {
    match name {
        "AGENTS.md" => Ok(()),
        other => bail!("unsupported instruction file: {other}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn reads_and_writes_instruction_files_safely() {
        let dir = tempdir().unwrap();
        write_instruction_file(dir.path(), "AGENTS.md", "# Rules\nBe concise.", true).unwrap();
        assert!(write_instruction_file(dir.path(), "AGENTS.md", "", true).is_err());
        assert_eq!(
            read_instruction_file(dir.path(), "AGENTS.md").unwrap(),
            "# Rules\nBe concise."
        );
        write_instruction_file(dir.path(), "AGENTS.md", "updated", false).unwrap();
        assert_eq!(
            read_instruction_file(dir.path(), "AGENTS.md").unwrap(),
            "updated"
        );
        assert!(write_instruction_file(dir.path(), "../evil.md", "nope", false).is_err());
    }
}

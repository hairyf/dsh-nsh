use super::{InstalledSkill, open_drop, read_markdown};
use anyhow::{Context, Result, ensure};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

const PREFIX: &str = ".dsh-nsh-disabled-";
const INVALID: &str = "skills/not-found";

// DSH's user-dsh provider outranks user-agents, but project skills win over
// both. A flat manifest can override invocation policy for this DSH home only.
fn declaration(skill: &InstalledSkill) -> Result<(String, String)> {
    let name = &skill.entry.name;
    ensure!(
        name.len() <= 128
            && name.split('-').all(|part| !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())),
        INVALID
    );
    let path = skill.entry.path.as_deref().context(INVALID)?;
    let identity = Sha256::digest(path.as_bytes());
    let content = format!(
        "---\nname: {name}\ndescription: Disabled shared skill\nuser-invocable: false\ndisable-model-invocation: true\n---\n<!-- dsh-nsh:{identity:x} -->\n"
    );
    Ok((format!("{PREFIX}{name}.md"), content))
}

pub(super) fn root() -> Option<PathBuf> {
    std::env::var_os("DSH_AGENTS_HOME")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|dir| dir.join(".agents")))
        .map(|dir| dir.join("skills"))
}

pub(super) fn status(home: &Path, skill: &mut InstalledSkill) {
    skill.toggleable = false;
    let Ok((file, content)) = declaration(skill) else {
        return;
    };
    let path = home.join("skills").join(file);
    match fs::symlink_metadata(&path) {
        Ok(_) if read_markdown(&path).is_ok_and(|value| value == content) => {
            skill.enabled = false;
            skill.toggleable = true;
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => skill.toggleable = true,
        _ => {}
    }
}

pub(super) fn toggle(home: &Path, skill: &mut InstalledSkill, enabled: bool) -> Result<()> {
    if enabled == skill.enabled {
        return Ok(());
    }
    let (file, content) = declaration(skill)?;
    let root = home.join("skills");
    fs::create_dir_all(&root)?;
    ensure!(open_drop(&root).is_some(), INVALID);
    let target = root.join(file);
    if enabled {
        ensure!(read_markdown(&target)? == content, INVALID);
        fs::remove_file(target)?;
    } else {
        let mut tmp = tempfile::NamedTempFile::new_in(&root)?;
        tmp.write_all(content.as_bytes())?;
        tmp.persist_noclobber(target)
            .context("skills/already-installed")?;
    }
    skill.enabled = enabled;
    Ok(())
}

pub(super) fn has_overrides(home: &Path) -> bool {
    fs::read_dir(home.join("skills")).is_ok_and(|entries| {
        entries
            .flatten()
            .any(|e| e.file_name().to_string_lossy().starts_with(PREFIX))
    })
}

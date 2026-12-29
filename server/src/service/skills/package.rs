use super::{InstalledSkill, inventory, parse, read_markdown};
use crate::service::clipboard_images::open_drop;
use anyhow::{Context, Result, ensure};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
};
use zip::ZipArchive;

pub(super) const MAX_PACKAGE: usize = 32 * 1024 * 1024;
const INVALID: &str = "skills/invalid-package";
const CONFLICT: &str = "skills/already-installed";
const LARGE: &str = "skills/too-large";

pub(super) fn component(part: &str) -> bool {
    #[cfg(windows)]
    if !crate::service::clipboard_images::valid_windows_name(part) {
        return false;
    }
    !matches!(part, "" | "." | "..")
        && !part.ends_with([' ', '.'])
        && !part.eq_ignore_ascii_case(".git")
        && !part.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !part.chars().any(char::is_control)
}

#[derive(Default)]
pub(super) struct Package {
    files: BTreeMap<String, Vec<u8>>,
    pub(super) repository: Option<String>,
}

impl Package {
    pub(super) fn add(&mut self, path: &str, file: impl Read, remaining: &mut usize) -> Result<()> {
        ensure!(
            path.split('/').all(component) && path.split('/').count() <= 32,
            INVALID
        );
        ensure!(self.files.len() < 1024, LARGE);
        let mut bytes = Vec::new();
        file.take((*remaining + 1) as u64).read_to_end(&mut bytes)?;
        *remaining = remaining.checked_sub(bytes.len()).context(LARGE)?;
        ensure!(self.files.insert(path.into(), bytes).is_none(), INVALID);
        Ok(())
    }

    pub(super) fn archive(bytes: Vec<u8>, slug: Option<&str>) -> Result<Self> {
        let mut zip = ZipArchive::new(Cursor::new(bytes))?;
        ensure!(zip.len() <= 32768, LARGE);
        // A GitHub repository may contain dozens of unrelated skills. Extract only the
        // requested folder, or the repository root if its manifest matches the slug.
        let mut candidates = Vec::new();
        for name in zip.file_names() {
            if let Some(prefix) = name.strip_suffix("SKILL.md")
                && (prefix.is_empty() || prefix.ends_with('/'))
                && slug.is_none_or(|s| {
                    prefix.trim_end_matches('/').rsplit('/').next() == Some(s)
                        || prefix.matches('/').count() == 1
                })
            {
                candidates.push(prefix.to_owned());
            }
        }
        candidates.sort_by_key(|path| path.matches('/').count());
        let mut selected = None;
        for prefix in candidates.into_iter().take(32) {
            let mut content = String::new();
            let entry = zip.by_name(&format!("{prefix}SKILL.md"))?;
            ensure!(entry.is_file() && entry.size() <= 1024 * 1024, INVALID);
            entry.take(1024 * 1024 + 1).read_to_string(&mut content)?;
            let fallback = prefix
                .trim_end_matches('/')
                .rsplit('/')
                .next()
                .unwrap_or_default();
            let Ok(skill) = parse(&content, fallback, Path::new("SKILL.md"), "user", true) else {
                continue;
            };
            if slug.is_none_or(|s| skill.entry.name.eq_ignore_ascii_case(s) || fallback == s) {
                selected = Some(prefix);
                break;
            }
        }
        let prefix = selected.context("skills/manifest-not-found")?;
        let mut package = Self::default();
        let mut remaining = MAX_PACKAGE;
        for index in 0..zip.len() {
            let entry = zip.by_index(index)?;
            let Some(path) = entry.name().strip_prefix(&prefix) else {
                continue;
            };
            if entry.is_dir() {
                continue;
            }
            ensure!(entry.is_file(), INVALID);
            let path = path.to_owned();
            package.add(&path, entry, &mut remaining)?;
        }
        Ok(package)
    }

    pub(super) fn local(path: &Path) -> Result<Self> {
        let root = if path.file_name().is_some_and(|n| n == "SKILL.md") {
            path.parent().context(INVALID)?
        } else {
            path
        };
        ensure!(
            root.is_absolute()
                && !root
                    .components()
                    .any(|part| matches!(part, std::path::Component::ParentDir)),
            INVALID
        );
        let mut package = Self::default();
        let mut remaining = MAX_PACKAGE;
        let mut dirs = vec![String::new()];
        let mut count = 0;
        ensure!(
            open_drop(&root.join("SKILL.md")).is_some(),
            "skills/manifest-not-found"
        );
        while let Some(prefix) = dirs.pop() {
            for child in fs::read_dir(root.join(&prefix))? {
                count += 1;
                ensure!(count <= 2048, LARGE);
                let child = child?;
                let name = child.file_name();
                let name = name.to_str().context(INVALID)?;
                if name.eq_ignore_ascii_case(".git") {
                    continue;
                }
                ensure!(component(name), INVALID);
                let path = format!("{prefix}{name}");
                let file = open_drop(&child.path()).context(INVALID)?;
                let info = file.metadata()?;
                if info.is_dir() {
                    ensure!(path.matches('/').count() < 32, LARGE);
                    dirs.push(format!("{path}/"));
                } else {
                    ensure!(info.is_file(), INVALID);
                    package.add(&path, file, &mut remaining)?;
                }
            }
        }
        Ok(package)
    }

    pub(super) fn markdown(&self) -> Result<&str> {
        let bytes = self.files.get("SKILL.md").context(INVALID)?;
        ensure!(bytes.len() <= 1024 * 1024, "skills/file-too-large");
        std::str::from_utf8(bytes).context(INVALID)
    }

    fn stage(
        self,
        home: &Path,
        staging: &Path,
        names: &mut HashSet<String>,
    ) -> Result<(InstalledSkill, PathBuf)> {
        let mut skill = parse(self.markdown()?, "", Path::new("SKILL.md"), "user", true)?;
        let name = &skill.entry.name;
        ensure!(
            component(name) && name.len() <= 128 && !name.starts_with('.'),
            INVALID
        );
        ensure!(names.insert(name.to_lowercase()), CONFLICT);
        let target = destination(home, true, name)?;
        for (path, bytes) in self.files {
            if path.eq_ignore_ascii_case(super::repository::ORIGIN) {
                continue;
            }
            let file = staging.join(path);
            fs::create_dir_all(file.parent().context(INVALID)?)?;
            fs::File::create_new(file)?.write_all(&bytes)?;
        }
        if let Some(url) = self.repository {
            fs::File::create_new(staging.join(super::repository::ORIGIN))?
                .write_all(url.as_bytes())?;
            skill.repository = Some(url);
        }
        skill.entry.path = Some(target.join("SKILL.md").to_string_lossy().into_owned());
        Ok((skill, target))
    }
}

pub(super) fn install(
    packages: Vec<Package>,
    home: &Path,
    progress: Option<&super::progress::Progress>,
) -> Result<Vec<InstalledSkill>> {
    ensure!(!packages.is_empty(), "skills/manifest-not-found");
    let total = Some(packages.len());
    if let Some(progress) = progress {
        progress.set("installing", 0, total);
    }
    let mut names = inventory(None, home)
        .into_iter()
        .map(|s| s.entry.name.to_lowercase())
        .collect();
    let staging = tempfile::Builder::new()
        .prefix(".install-skills-")
        .tempdir_in(home)?;
    let mut skills = Vec::new();
    let mut moves = Vec::new();
    for (index, package) in packages.into_iter().enumerate() {
        let path = staging.path().join(index.to_string());
        let (skill, target) = package.stage(home, &path, &mut names)?;
        skills.push(skill);
        moves.push((path, target));
        if let Some(progress) = progress {
            progress.set("installing", skills.len(), total);
        }
    }
    publish(&moves)?;
    Ok(skills)
}

pub(super) fn publish(moves: &[(PathBuf, PathBuf)]) -> Result<()> {
    for (index, (path, target)) in moves.iter().enumerate() {
        if let Err(error) = fs::rename(path, target) {
            let mut rollback_error = None;
            for (previous, installed) in moves[..index].iter().rev() {
                if let Err(err) = fs::rename(installed, previous) {
                    rollback_error = Some(err);
                }
            }
            if let Some(err) = rollback_error {
                return Err(err).context("skills/rollback-failed");
            }
            return Err(error.into());
        }
    }
    Ok(())
}

fn destination(home: &Path, enabled: bool, name: &str) -> Result<PathBuf> {
    ensure!(component(name), INVALID);
    let root = home.join(if enabled { "skills" } else { "skills-disabled" });
    fs::create_dir_all(&root)?;
    ensure!(open_drop(&root).is_some(), INVALID);
    let target = root.join(name);
    match fs::symlink_metadata(&target) {
        Ok(_) => anyhow::bail!(CONFLICT),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    Ok(target)
}

pub(super) fn change(
    home: &Path,
    name: &str,
    path: Option<&str>,
    enabled: Option<bool>,
) -> Result<Option<InstalledSkill>> {
    let mut skill = inventory(None, home)
        .into_iter()
        .find(|s| {
            s.entry.name == name
                && match path {
                    Some(path) => s.entry.path.as_deref() == Some(path),
                    None => s.manageable,
                }
        })
        .context("skills/not-found")?;
    if !skill.manageable {
        ensure!(skill.toggleable, "skills/not-found");
        super::shared::toggle(home, &mut skill, enabled.context("skills/not-found")?)?;
        return Ok(Some(skill));
    }
    let manifest = Path::new(skill.entry.path.as_deref().context(INVALID)?);
    let source = manifest.parent().context(INVALID)?;
    let dir = source
        .file_name()
        .and_then(|s| s.to_str())
        .context(INVALID)?;
    let current = parse(
        &read_markdown(manifest)?,
        dir,
        manifest,
        "user",
        skill.enabled,
    )?;
    ensure!(current.entry.name == name, INVALID);
    if let Some(enabled) = enabled {
        if enabled != skill.enabled {
            let target = destination(home, enabled, dir)?;
            fs::rename(source, &target)?;
            skill.enabled = enabled;
            skill.entry.path = Some(target.join("SKILL.md").to_string_lossy().into_owned());
        }
        Ok(Some(skill))
    } else {
        let trash = tempfile::Builder::new()
            .prefix(".remove-skill-")
            .tempdir_in(home)?;
        fs::rename(source, trash.path().join("removed"))?;
        Ok(None)
    }
}

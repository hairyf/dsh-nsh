use super::{
    DshNshService, SkillEntry, catalog::parse_skills, clipboard_images::open_drop, require_str,
};
use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};

mod fetch;
mod market;
mod package;
mod progress;
pub(super) use progress::Imports;
mod repository;
mod shared;
mod system;
#[cfg(test)]
mod tests;

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
struct Frontmatter {
    name: Option<String>,
    #[serde(default)]
    description: String,
    #[serde(alias = "whenToUse")]
    when_to_use: Option<String>,
    disable_model_invocation: Option<bool>,
    user_invocable: Option<bool>,
}

#[derive(Serialize)]
struct InstalledSkill {
    #[serde(flatten)]
    entry: SkillEntry,
    source: &'static str,
    enabled: bool,
    manageable: bool,
    toggleable: bool,
    readable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    repository: Option<String>,
    #[serde(skip)]
    invocable: bool,
}

fn parse(
    markdown: &str,
    fallback: &str,
    path: &Path,
    source: &'static str,
    enabled: bool,
) -> Result<InstalledSkill> {
    let mut lines = markdown.trim_start_matches('\u{feff}').lines();
    ensure!(lines.next() == Some("---"), "skills/frontmatter");
    let mut header = String::new();
    loop {
        let line = lines
            .next()
            .ok_or_else(|| anyhow::anyhow!("skills/frontmatter"))?;
        if line.trim_end() == "---" {
            break;
        }
        ensure!(header.len() + line.len() <= 65536, "skills/frontmatter");
        header.push_str(line);
        header.push('\n');
    }
    let data: Frontmatter = serde_saphyr::from_str(&header).context("skills/frontmatter")?;
    let name = data
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback);
    Ok(InstalledSkill {
        entry: SkillEntry {
            name: name.into(),
            description: data.description.trim().into(),
            path: Some(path.to_string_lossy().into_owned()),
            when_to_use: data.when_to_use,
            model_invocable: data.disable_model_invocation != Some(true),
        },
        source,
        enabled,
        manageable: source == "user",
        toggleable: source == "user",
        readable: true,
        repository: None,
        invocable: data.user_invocable != Some(false),
    })
}

fn read_markdown(path: &Path) -> Result<String> {
    let mut content = String::new();
    let file = open_drop(path).context("skills/invalid-file")?;
    ensure!(file.metadata()?.is_file(), "skills/invalid-file");
    file.take(1024 * 1024 + 1).read_to_string(&mut content)?;
    ensure!(content.len() <= 1024 * 1024, "skills/file-too-large");
    Ok(content)
}

fn inventory(cwd: Option<&str>, home: &Path) -> Vec<InstalledSkill> {
    scan(cwd, home, shared::root(), &[])
}

fn scan(
    cwd: Option<&str>,
    home: &Path,
    shared_root: Option<PathBuf>,
    system: &[PathBuf],
) -> Vec<InstalledSkill> {
    let mut roots = vec![];
    if let Some(dir) = cwd.map(Path::new).filter(|p| p.is_absolute()) {
        let dir = dir
            .ancestors()
            .find(|ancestor| ancestor.join(".git").exists())
            .unwrap_or(dir);
        roots.push((dir.join(".dsh/skills"), "project", true, false));
        roots.push((dir.join(".agents/skills"), "project", true, false));
    }
    for root in system
        .iter()
        .filter(|path| path.ends_with("dsh-agent-preset/skills"))
    {
        roots.push((root.clone(), "host", true, false));
    }
    roots.push((home.join("skills"), "user", true, true));
    roots.push((home.join("skills-disabled"), "user", false, true));
    if let Some(shared) = shared_root {
        roots.push((shared, "user", true, false));
    }
    for root in system
        .iter()
        .filter(|path| !path.ends_with("dsh-agent-preset/skills"))
    {
        roots.push((root.clone(), "host", true, false));
    }
    let mut result = Vec::new();
    let mut seen = HashSet::new();
    for (root, source, enabled, manageable) in roots {
        if open_drop(&root).is_none() {
            continue;
        }
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        let mut dirs: Vec<_> = entries.flatten().collect();
        dirs.sort_by_key(|e| e.file_name());
        for dir in dirs {
            let name = dir.file_name();
            let Some(name) = name.to_str().filter(|s| !s.starts_with('.')) else {
                continue;
            };
            let flat = dir.file_type().is_ok_and(|ty| ty.is_file()) && name.ends_with(".md");
            let path = if flat {
                dir.path()
            } else {
                dir.path().join("SKILL.md")
            };
            let Ok(content) = read_markdown(&path) else {
                continue;
            };
            let fallback = if flat {
                name.trim_end_matches(".md")
            } else {
                name
            };
            let Ok(mut skill) = parse(&content, fallback, &path, source, enabled) else {
                continue;
            };
            skill.manageable = manageable && !flat;
            skill.toggleable = skill.manageable;
            if source == "user" && !manageable {
                shared::status(home, &mut skill);
            }
            if skill.manageable {
                skill.repository = repository::origin(&dir.path());
            }
            if seen.insert(skill.entry.name.to_lowercase()) {
                result.push(skill);
            }
        }
    }
    result
}

pub(super) fn scan_local_skills(
    cwd: Option<&str>,
    home: &Path,
    bundled: Option<PathBuf>,
) -> Vec<SkillEntry> {
    scan(cwd, home, shared::root(), bundled.as_slice())
        .into_iter()
        .filter(|s| s.enabled && s.invocable)
        .map(|s| s.entry)
        .collect()
}

pub(super) fn filter_disabled(entries: &mut Vec<SkillEntry>, cwd: Option<&str>, home: &Path) {
    if !shared::has_overrides(home) {
        return;
    }
    let disabled: Vec<_> = inventory(cwd, home)
        .into_iter()
        .filter(|s| !s.enabled && !s.manageable)
        .collect();
    entries.retain(|entry| {
        !disabled.iter().any(|s| {
            s.entry.name == entry.name && (entry.path.is_none() || s.entry.path == entry.path)
        })
    });
}

impl DshNshService {
    pub(super) fn skill_workspace(&self, sid: Option<&str>, cwd: Option<&str>) -> Option<String> {
        let state = self.state.lock().unwrap();
        let session = sid.and_then(|id| state.local_sessions.iter().find(|s| s.id == id));
        let cwd = session.and_then(|s| s.cwd.as_deref()).or(cwd)?;
        let mut registered = false;
        for workspace in &state.workspaces {
            let matches = std::iter::once(&workspace.path)
                .chain(&workspace.directories)
                .any(|p| Path::new(p) == Path::new(cwd));
            if workspace.exec_host_id.is_some()
                && (matches || session.and_then(|s| s.workspace_id.as_ref()) == Some(&workspace.id))
            {
                return None;
            }
            registered |= matches;
        }
        registered.then(|| cwd.to_owned())
    }

    pub(super) async fn skills(&self, action: &str, params: Value) -> Result<Value> {
        if action == "skills/importProgress" {
            ensure!(
                self.active_gateway.lock().unwrap().is_none(),
                "skills/local-only"
            );
            return self.skill_imports.read(&require_str(&params, "requestId")?);
        }
        let guard = self.lifecycle.lock().await;
        let conn = self.host_connection().await?;
        let remote = self.active_gateway.lock().unwrap().is_some();
        let sid = params["sessionId"].as_str().filter(|sid| !sid.is_empty());
        ensure!(
            !remote || (matches!(action, "skills/list" | "skills/inventory") && sid.is_some()),
            "skills/local-only"
        );
        let home = self.dsh_home.clone();
        match action {
            "skills/list" | "skills/detail" | "skills/inventory" => {
                let cwd = self.skill_workspace(sid, params["cwd"].as_str());
                let bin = self.runtime.status().dsh_bin;
                let bundled = self.runtime.bundled_skill_dir();
                let with_system = action != "skills/list" || sid.is_some();
                drop(guard);
                let mut rows = if remote {
                    vec![]
                } else {
                    tokio::task::spawn_blocking(move || {
                        let mut system = Vec::new();
                        if with_system {
                            system = system::roots(bin.as_deref());
                            system.extend(bundled);
                        }
                        scan(cwd.as_deref(), &home, shared::root(), &system)
                    })
                    .await?
                };
                if action == "skills/detail" {
                    let name = require_str(&params, "name")?;
                    let skill = rows
                        .iter()
                        .find(|s| s.entry.name == name)
                        .context("skills/not-found")?;
                    let path = skill.entry.path.as_deref().context("skills/not-found")?;
                    return Ok(json!({"content":read_markdown(Path::new(path))?}));
                }
                let mut system_error = sid.is_none() && !rows.iter().any(|s| s.source == "host");
                if let Some(sid) = sid {
                    let fetched =
                        tokio::time::timeout(Duration::from_secs(10), conn.skills_list(sid)).await;
                    match fetched {
                        Ok(Ok(value)) => {
                            let mut seen: HashSet<_> =
                                rows.iter().map(|s| s.entry.name.to_lowercase()).collect();
                            for entry in parse_skills(&value) {
                                if seen.insert(entry.name.to_lowercase()) {
                                    rows.push(InstalledSkill {
                                        entry,
                                        source: "host",
                                        enabled: true,
                                        manageable: false,
                                        toggleable: false,
                                        readable: false,
                                        repository: None,
                                        invocable: true,
                                    });
                                }
                            }
                        }
                        _ if action == "skills/inventory" => system_error = true,
                        Err(err) if remote || rows.is_empty() => return Err(err.into()),
                        Ok(Err(err)) if remote || rows.is_empty() => return Err(err),
                        _ => {}
                    }
                }
                if action == "skills/inventory" {
                    let mut result = json!({"items":rows});
                    if system_error {
                        result["systemError"] = json!("skills/system-unavailable");
                    }
                    return Ok(result);
                }
                Ok(json!(rows))
            }
            "skills/sources" => Ok(json!(market::sources(&home)?)),
            "skills/saveSources" => market::save(&home, params["sources"].clone()),
            "skills/market" | "skills/marketPage" => {
                let sources = market::sources(&home)?;
                drop(guard);
                if action == "skills/marketPage" {
                    return market::page(&sources, &params).await;
                }
                market::search(&sources, params["query"].as_str().unwrap_or_default()).await
            }
            "skills/marketDetail" => {
                let sources = market::sources(&home)?;
                let id = require_str(&params, "id")?;
                drop(guard);
                let package = market::download(&sources, &id).await?;
                Ok(json!({"content": package.markdown()?}))
            }
            "skills/install" | "skills/import" | "skills/importRepository" => {
                drop(guard);
                let import =
                    if action == "skills/importRepository" && params.get("requestId").is_some() {
                        Some(
                            self.skill_imports
                                .start(&require_str(&params, "requestId")?)?,
                        )
                    } else {
                        None
                    };
                let progress = import.as_ref().map(|op| op.progress.clone());
                let packages = match action {
                    "skills/importRepository" => {
                        repository::download(&require_str(&params, "url")?, progress.clone())
                            .await?
                    }
                    "skills/install" => {
                        let id = require_str(&params, "id")?;
                        vec![market::download(&market::sources(&home)?, &id).await?]
                    }
                    _ => {
                        let path = require_str(&params, "path")?;
                        vec![
                            tokio::task::spawn_blocking(move || {
                                package::Package::local(Path::new(&path))
                            })
                            .await??,
                        ]
                    }
                };
                // Downloads may outlive the selected device or the source configuration.
                let _guard = self.lifecycle.lock().await;
                let current = self.host_connection().await?;
                ensure!(
                    self.active_gateway.lock().unwrap().is_none()
                        && current.base_url == conn.base_url
                        && current.launch_token == conn.launch_token
                        && current.cookie == conn.cookie,
                    "skills/device-changed"
                );
                if action == "skills/install" {
                    market::resolve(&market::sources(&home)?, &require_str(&params, "id")?)?;
                }
                let skills = tokio::task::spawn_blocking(move || {
                    package::install(packages, &home, progress.as_ref())
                })
                .await??;
                if let Some(op) = import {
                    op.progress.set("done", skills.len(), Some(skills.len()));
                }
                self.catalog.invalidate_selection();
                if action == "skills/importRepository" {
                    Ok(json!(skills))
                } else {
                    Ok(json!(skills.first().context("skills/manifest-not-found")?))
                }
            }
            "skills/removeRepository" => {
                let url = require_str(&params, "url")?;
                let names = serde_json::from_value(params["names"].clone())?;
                tokio::task::spawn_blocking(move || repository::remove(&home, &url, names))
                    .await??;
                self.catalog.invalidate_selection();
                Ok(json!({"ok":true}))
            }
            "skills/toggle" | "skills/remove" => {
                let name = require_str(&params, "name")?;
                let enabled = if action == "skills/toggle" {
                    Some(
                        params["enabled"]
                            .as_bool()
                            .context("skills/invalid-enabled")?,
                    )
                } else {
                    None
                };
                let skill = tokio::task::spawn_blocking(move || {
                    package::change(&home, &name, params["path"].as_str(), enabled)
                })
                .await??;
                self.catalog.invalidate_selection();
                Ok(match skill {
                    Some(skill) => json!(skill),
                    None => json!({"ok":true}),
                })
            }
            _ => bail!("skills/invalid-action"),
        }
    }
}

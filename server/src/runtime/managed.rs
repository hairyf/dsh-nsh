//! Lifetime locks for installed engines. Tooling, profiles and official runtimes are never candidates.
use crate::install;
use anyhow::{Context, Result};
use semver::Version;
use std::{
    fs::{self, File},
    path::Path,
};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use uuid::Uuid;

pub(crate) const ENTRY: &str = "node_modules/@deepseek-ai/dsh/lib/bin.js";

pub(crate) fn lock_file(home: &Path, dir: &Path) -> Result<File> {
    let name = dir
        .file_name()
        .and_then(|s| s.to_str())
        .context("missing runtime name")?;
    let locks = home.join("dsh-nsh/runtime-locks");
    fs::create_dir_all(&locks)?;
    Ok(File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(locks.join(format!("{name}.lock")))?)
}

pub(crate) fn lease(home: &Path, dir: &Path) -> Result<File> {
    let lock = lock_file(home, dir)?;
    fs2::FileExt::try_lock_shared(&lock).context("DSH runtime is being replaced")?;
    Ok(lock)
}

fn version(dir: &Path) -> Option<Version> {
    Version::parse(dir.file_name()?.to_str()?.strip_prefix("nsh-runtime-")?).ok()
}

fn legacy(dir: &Path) -> bool {
    let Some(name) = dir.file_name().and_then(|s| s.to_str()) else {
        return false;
    };
    Uuid::parse_str(name).is_ok_and(|id| id.to_string() == name)
}

pub(crate) fn binary_lease(home: &Path, binary: &Path) -> Result<Option<File>> {
    let root = home.join("dsh-runtimes");
    let updates = install::updates_dir(home);
    let dir = binary.ancestors().find(|dir| {
        (dir.parent() == Some(&root) && version(dir).is_some())
            || (dir.parent() == Some(&updates) && legacy(dir))
    });
    dir.map(|d| lease(home, d)).transpose()
}

pub(crate) fn plain_dir(path: &Path) -> bool {
    let Ok(meta) = path.symlink_metadata() else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return false;
        }
    }
    meta.is_dir()
}

pub(crate) fn npm_version(dir: &Path) -> Option<Version> {
    let pkg = dir.join("node_modules/@deepseek-ai/dsh");
    if dir.join(".nsh-installing").exists()
        || !pkg.ancestors().take(4).all(plain_dir)
        || !plain_dir(&pkg.join("lib"))
        || !dir.join(ENTRY).symlink_metadata().ok()?.is_file()
        || !pkg.join("package.json").symlink_metadata().ok()?.is_file()
    {
        return None;
    }
    let meta: serde_json::Value =
        serde_json::from_slice(&fs::read(pkg.join("package.json")).ok()?).ok()?;
    if meta["name"] != install::NPM_DSH_PACKAGE {
        return None;
    }
    Version::parse(meta["version"].as_str()?).ok()
}

// Existing wheel installs predate metadata markers. Require the platform-specific
// runtime and its bundled search helper, without executing either file.
pub(crate) fn installed_version(dir: &Path) -> Option<Version> {
    if !plain_dir(dir) {
        return None;
    }
    if legacy(dir) {
        return npm_version(dir);
    }
    let ver = version(dir)?;
    if dir.join("npm").exists() {
        return npm_version(&dir.join("npm")).filter(|installed| installed == &ver);
    }
    let name = install::current_platform_target()?.binary_name;
    let helper = name
        .strip_suffix(".exe")
        .map_or_else(|| format!("{name}-rg"), |s| format!("{s}-rg.exe"));
    [name, &helper]
        .iter()
        .all(|file| {
            dir.join(file)
                .symlink_metadata()
                .is_ok_and(|m| m.is_file() && m.len() > 0)
        })
        .then_some(ver)
}

// Old NSH builds and commands launched in a terminal do not hold a lease.
fn in_use(dir: &Path, system: &System) -> bool {
    system.processes().values().any(|p| {
        p.exe().is_some_and(|exe| exe.starts_with(dir))
            || p.cmd().iter().any(|arg| Path::new(arg).starts_with(dir))
    })
}

pub(crate) fn remove_unused(home: &Path, dir: &Path, ver: &Version) {
    let root = home.join("dsh-runtimes");
    let updates = install::updates_dir(home);
    if !plain_dir(&root)
        || (dir != install::version_dir(home, ver)
            && !(dir.parent() == Some(&updates) && plain_dir(&updates) && legacy(dir)))
    {
        return;
    }
    let Ok(lock) = lock_file(home, dir) else {
        return;
    };
    if fs2::FileExt::try_lock_exclusive(&lock).is_err()
        || install::selected_update(home).is_some_and(|path| path.starts_with(dir))
        || installed_version(dir).as_ref() != Some(ver)
    {
        return;
    }
    let Ok(mut system) = System::new() else {
        return;
    };
    let scan = ProcessRefreshKind::nothing()
        .with_cmd(UpdateKind::Always)
        .with_exe(UpdateKind::Always);
    if system.refresh_processes_specifics(ProcessesToUpdate::All, true, scan) == 0
        || in_use(dir, &system)
    {
        return;
    }
    // Retire atomically so a partial deletion cannot be discovered on the next launch.
    let tombstone = dir.with_file_name(format!(".nsh-retired-{}", Uuid::new_v4()));
    if fs::rename(dir, &tombstone).is_ok() {
        let _ = fs::remove_dir_all(tombstone);
    }
}

pub(crate) fn cleanup(home: &Path, entry: &Path, current: &Version) {
    let root = home.join("dsh-runtimes");
    let updates = install::updates_dir(home);
    let active = install::version_dir(home, current);
    if !plain_dir(&root)
        || !entry.starts_with(&active)
        || !entry.is_file()
        || installed_version(&active).as_ref() != Some(current)
        || install::explicit_dsh().is_some()
        || install::selected_update(home).is_some_and(|selected| selected != entry)
    {
        return;
    }
    for base in [&root, &updates] {
        if !plain_dir(base) {
            continue;
        }
        for child in fs::read_dir(base).into_iter().flatten().flatten() {
            let dir = child.path();
            if dir == active
                || (base == &updates && !legacy(&dir))
                || (base == &root && version(&dir).is_none())
            {
                continue;
            }
            if let Some(ver) = installed_version(&dir)
                && ver.cmp_precedence(current).is_lt()
            {
                remove_unused(home, &dir, &ver);
            }
        }
    }
    // Preserve baseline consent, but a UUID with no remaining payload is obsolete.
    if !plain_dir(&updates)
        || !fs::read_dir(&updates).is_ok_and(|mut entries| {
            entries.all(|item| {
                item.is_ok_and(|e| {
                    matches!(e.file_name().to_str(), Some("active" | "update.lock"))
                        && e.file_type().is_ok_and(|kind| kind.is_file())
                })
            })
        })
    {
        return;
    }
    let selection = updates.join("active");
    if selection.exists() {
        let active_file = install::active_file(home);
        if !active_file.is_file() {
            let Ok(previous) = fs::read_to_string(&selection) else {
                return;
            };
            if previous.trim() == install::DSH_VERSION && current == &install::baseline() {
                if crate::store::write_atomic(&active_file, previous.as_bytes(), true).is_err() {
                    return;
                }
            } else if Uuid::parse_str(previous.trim()).is_err() {
                return;
            }
        }
        let _ = fs::remove_file(selection);
    }
    let _ = fs::remove_file(updates.join("update.lock"));
    let _ = fs::remove_dir(updates);
}

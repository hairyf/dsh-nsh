//! Native file gestures operate only on registered workspaces on this device.
use super::{DshNshService, clipboard_images::open_drop, require_str};
use anyhow::{Context, Result, bail, ensure};
use cap_std::fs::{Dir, OpenOptions};
use serde_json::{Value, json};
use std::{
    io,
    path::{Path, PathBuf},
};

mod copy;
mod open;
mod search;
pub(super) use open::{external_document, reveal};
#[cfg(test)]
mod tests;

impl DshNshService {
    pub(super) async fn create_project_folder(&self, params: Value) -> Result<Value> {
        let _guard = self.lifecycle.lock().await;
        ensure!(
            cfg!(any(windows, target_os = "linux", target_os = "macos"))
                && self.active_gateway.lock().unwrap().is_none()
                && self.runtime_status().connected,
            "files/local-only"
        );
        self.host_connection().await?;
        let name = require_str(&params, "name")?;
        tokio::task::spawn_blocking(move || {
            let home = dirs::home_dir().context("files/no-home")?;
            let path = create_project(&home, name.trim())?;
            Ok(json!({"path":path}))
        })
        .await?
    }

    pub(super) async fn local_files(&self, action: &str, params: Value) -> Result<Value> {
        // Device changes install the new inventory before replacing the connection.
        // Take the same lifecycle lock when choosing the workspace for this gesture.
        let root = {
            let _guard = self.lifecycle.lock().await;
            ensure!(
                cfg!(any(windows, target_os = "linux", target_os = "macos"))
                    && self.active_gateway.lock().unwrap().is_none()
                    && self.runtime_status().connected,
                "files/local-only"
            );
            self.host_connection().await?;
            let cwd = require_str(&params, "cwd")?;
            ensure!(
                crate::ssh_workspace::project::project_key(&cwd).is_none(),
                "files/local-only"
            );
            let root = local_path(&cwd)?;
            let session = params
                .get("sessionId")
                .map(|_| self.session_summary(&require_str(&params, "sessionId")?))
                .transpose()?;
            if let Some(s) = &session {
                ensure!(
                    s.backend == "dsh"
                        && s.cwd.as_deref().map(local_path).transpose()?.as_ref() == Some(&root),
                    "files/workspace"
                );
            }
            let id = session.as_ref().and_then(|s| s.workspace_id.as_ref());
            let state = self.state.lock().unwrap();
            let mut registered = false;
            for workspace in &state.workspaces {
                let matches = std::iter::once(&workspace.path)
                    .chain(&workspace.directories)
                    .any(|p| local_path(p).is_ok_and(|p| p == root));
                if matches {
                    ensure!(workspace.exec_host_id.is_none(), "files/local-only");
                    registered |= id.is_none_or(|id| &workspace.id == id);
                }
            }
            ensure!(registered, "files/workspace");
            root
        };
        let action = action.to_owned();
        tokio::task::spawn_blocking(move || {
            let workspace = Directory::new(&root)?;
            match action.as_str() {
                "files/import" => workspace.import(params),
                "files/manage" => workspace.manage(params),
                "files/open" => open::handle(&workspace, params),
                "files/searchText" => search::find(&workspace.dir, params),
                _ => bail!("files/invalid-action"),
            }
        })
        .await?
    }
}

const INVALID: &str = "files/invalid-path";

fn create_project(home: &Path, name: &str) -> Result<PathBuf> {
    let name = valid_name(name)?;
    let mut parent = Directory::new(home)?;
    for part in ["DSH", "Projects"] {
        if let Err(err) = parent.dir.create_dir(part)
            && err.kind() != io::ErrorKind::AlreadyExists
        {
            return Err(err.into());
        }
        parent = parent.child(part)?;
    }
    parent.dir.create_dir(name).map_err(conflict)?;
    Ok(parent.path.join(name))
}

fn local_path(value: &str) -> Result<PathBuf> {
    #[cfg(windows)]
    let value = value.strip_prefix(r"\\?\").unwrap_or(value);
    let path = Path::new(value);
    ensure!(
        path.is_absolute()
            && !value.starts_with("//")
            && !value
                .split(['/', '\\'])
                .any(|part| matches!(part, "." | "..")),
        INVALID
    );
    Ok(path.to_owned())
}

fn valid_name(name: &str) -> Result<&str> {
    ensure!(
        !matches!(name, "" | "." | "..") && !name.contains(['/', '\\', ':', '\0']),
        INVALID
    );
    #[cfg(windows)]
    ensure!(super::clipboard_images::valid_windows_name(name), INVALID);
    Ok(name)
}

fn relative<'a>(params: &'a Value, key: &str) -> Result<&'a str> {
    let path = params[key].as_str().context(INVALID)?;
    if !path.is_empty() {
        for part in path.split('/') {
            valid_name(part)?;
        }
    }
    Ok(path)
}

struct Directory {
    path: PathBuf,
    dir: Dir,
}

impl Directory {
    fn new(path: &Path) -> Result<Self> {
        let file = open_drop(path).context(INVALID)?;
        ensure!(file.metadata()?.is_dir(), INVALID);
        Ok(Self {
            path: path.to_owned(),
            dir: Dir::from_std_file(file),
        })
    }

    fn child(&self, path: &str) -> Result<Self> {
        Self::new(&self.path.join(path))
    }

    fn manage(&self, params: Value) -> Result<Value> {
        let path = relative(&params, "path")?;
        let action = params["action"].as_str().context("files/invalid-action")?;
        let new_name = || valid_name(params["name"].as_str().context(INVALID)?);
        let result = match action {
            "createFile" | "createDirectory" => {
                let parent = self.child(path)?;
                let name = new_name()?;
                if action == "createDirectory" {
                    parent.dir.create_dir(name).map_err(conflict)?;
                } else {
                    parent
                        .dir
                        .open_with(name, OpenOptions::new().write(true).create_new(true))
                        .map_err(conflict)?;
                }
                joined(path, name)
            }
            "rename" | "delete" => {
                ensure!(!path.is_empty(), INVALID);
                let (directory, name) = path.rsplit_once('/').unwrap_or(("", path));
                let parent = self.child(directory)?;
                let info = parent.dir.symlink_metadata(name)?;
                ensure!(!link(&info) && (info.is_file() || info.is_dir()), INVALID);
                if action == "rename" {
                    let new = new_name()?;
                    parent.rename(name, new).map_err(conflict)?;
                    joined(directory, new)
                } else {
                    if info.is_dir() {
                        parent.dir.remove_dir_all(name)?;
                    } else {
                        parent.dir.remove_file(name)?;
                    }
                    path.to_owned()
                }
            }
            "copy" => {
                ensure!(!path.is_empty(), INVALID);
                let directory = relative(&params, "directory")?;
                let name = self.child(directory)?.copy(&self.path.join(path))?;
                joined(directory, &name)
            }
            _ => bail!("files/invalid-action"),
        };
        Ok(json!({"path":result}))
    }

    // A preflight existence check followed by std::fs::rename would overwrite
    // a concurrently created destination. Request exclusive rename from the OS.
    #[cfg(windows)]
    fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::MoveFileW;
        let wide = |name| {
            self.path
                .join(name)
                .as_os_str()
                .encode_wide()
                .chain([0])
                .collect::<Vec<_>>()
        };
        let from = wide(from);
        let to = wide(to);
        // SAFETY: both paths are NUL terminated and live through the call.
        if unsafe { MoveFileW(from.as_ptr(), to.as_ptr()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    #[cfg(any(target_os = "linux", target_os = "macos"))]
    fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        use std::{ffi::CString, os::fd::AsRawFd};
        let fd = self.dir.as_raw_fd();
        let from = CString::new(from)?;
        let to = CString::new(to)?;
        // SAFETY: directory descriptor and C strings remain valid for the call.
        #[cfg(target_os = "linux")]
        let status = unsafe {
            libc::syscall(
                libc::SYS_renameat2,
                fd,
                from.as_ptr(),
                fd,
                to.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        };
        #[cfg(target_os = "macos")]
        let status =
            unsafe { libc::renameatx_np(fd, from.as_ptr(), fd, to.as_ptr(), libc::RENAME_EXCL) };
        if status != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    fn rename(&self, _: &str, _: &str) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

fn link(info: &cap_std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use cap_std::fs::MetadataExt;
        info.file_attributes()
            & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
            != 0
    }
    #[cfg(not(windows))]
    info.is_symlink()
}

fn conflict(error: io::Error) -> anyhow::Error {
    if error.kind() == io::ErrorKind::AlreadyExists {
        anyhow::anyhow!("files/exists")
    } else {
        error.into()
    }
}

fn joined(directory: &str, name: &str) -> String {
    if directory.is_empty() {
        name.to_owned()
    } else {
        format!("{directory}/{name}")
    }
}

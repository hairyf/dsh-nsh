use super::*;
use crate::{
    service::{clipboard_images::LIMIT, image_viewer},
    types::FileLinkOpenBehavior,
};
use std::io::Read;

#[derive(Debug, PartialEq, Eq)]
enum Action {
    Inline,
    External,
    Reveal,
}

pub(super) fn handle(workspace: &Directory, params: Value) -> Result<Value> {
    let path = relative(&params, "path")?;
    let path = workspace.path.join(path);
    let preference = serde_json::from_value(params["preference"].clone())?;
    let file = open_drop(&path).context(INVALID)?;
    let result = match decide(&path, &file, preference)? {
        Action::Inline => "inline_preview",
        Action::External if image_viewer::launch(&path).is_ok() => "opened_external",
        Action::External | Action::Reveal => {
            reveal(&path).context("files/open-failed")?;
            "revealed_in_file_manager"
        }
    };
    Ok(json!({"action":result}))
}

pub(crate) fn external_document(path: &Path) -> Result<()> {
    let file = open_drop(path).context(INVALID)?;
    ensure!(decide(path, &file, FileLinkOpenBehavior::ExternalApp)? == Action::External,
        "files/open-unsupported");
    image_viewer::launch(path).context("files/open-failed")
}

fn decide(
    path: &Path,
    mut file: &std::fs::File,
    preference: FileLinkOpenBehavior,
) -> Result<Action> {
    use FileLinkOpenBehavior::*;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.len() > LIMIT as u64 {
        return Ok(Action::Reveal);
    }
    let mut header = [0; 512];
    let count = file.read(&mut header)?;
    let bytes = &header[..count];
    if [
        b"MZ".as_slice(),
        b"\x7fELF",
        b"[Desktop Entry]",
        b"[InternetShortcut]",
    ]
    .iter()
    .any(|sig| bytes.starts_with(sig))
    {
        return Ok(Action::Reveal);
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let ext = ext.as_str();
    // Only inert document/media associations may reach the desktop launcher.
    // Unknown formats can be displayed in the native text viewer, never launched.
    let text = !bytes.contains(&0);
    const MIB: u64 = 1024 * 1024;
    if matches!(ext, "xlsx" | "xlsm" | "ods") && meta.len() > 2 * MIB && preference != ExternalApp {
        return Ok(Action::Reveal);
    }
    let (auto_limit, external) = match ext {
        "png" | "jpg" | "jpeg" | "gif" | "webp" => (4 * MIB, true),
        "pdf" => (5 * MIB, true),
        "docx" | "xlsx" | "pptx" | "ppsx" | "odt" | "ods" | "odp" | "epub" | "zip" | "mp3"
        | "mp4" | "mov" | "m4v" | "m4a" | "wav" | "ogg" | "ogv" | "flac" | "webm" => (0, true),
        // The document reader can extract the content without running embedded macros.
        "docm" | "xlsm" | "pptm" | "ppsm" => (0, false),
        "txt" | "md" | "markdown" | "csv" | "tsv" | "log" | "rs" | "ts" | "tsx" | "jsx" | "go"
        | "java" | "c" | "h" | "cpp" | "cs" | "toml" | "json" | "jsonc" | "jsonl" | "yaml"
        | "yml" | "xml" | "css" | "mdx"
            if text =>
        {
            (MIB, true)
        }
        "html" | "htm" | "svg" | "bat" | "cmd" | "ps1" | "vbs" | "js" | "mjs" | "sh" | "bash"
        | "py" | "rb" | "pl" | "command"
            if text =>
        {
            (MIB, false)
        }
        "exe" | "dll" | "com" | "msi" | "scr" | "pif" | "lnk" | "url" | "desktop" | "app"
        | "reg" | "hta" | "jar" | "webloc" | "scf" => return Ok(Action::Reveal),
        _ if text => (MIB / 4, false),
        _ => return Ok(Action::Reveal),
    };
    let external = external && !bytes.starts_with(b"#!");
    #[cfg(unix)]
    let external =
        external && std::os::unix::fs::PermissionsExt::mode(&meta.permissions()) & 0o111 == 0;
    Ok(match preference {
        ExternalApp if external => Action::External,
        ExternalApp => Action::Reveal,
        Auto if auto_limit == 0 => {
            if external {
                Action::External
            } else {
                Action::Reveal
            }
        }
        Auto if meta.len() > auto_limit => Action::Reveal,
        InlinePreview if auto_limit == MIB / 4 && meta.len() > MIB => Action::Reveal,
        _ => Action::Inline,
    })
}

#[cfg(windows)]
pub(in crate::service) fn reveal(path: &Path) -> Result<()> {
    use std::{ffi::c_void, os::windows::ffi::OsStrExt, ptr};
    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(reserved: *mut c_void, flags: u32) -> i32;
        fn CoUninitialize();
    }
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ILCreateFromPathW(path: *const u16) -> *mut c_void;
        fn ILFree(item: *mut c_void);
        fn SHOpenFolderAndSelectItems(
            item: *const c_void,
            count: u32,
            children: *const *const c_void,
            flags: u32,
        ) -> i32;
    }
    let wide: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    // SAFETY: the path is terminated. Shell32 owns the item until ILFree;
    // passing zero children selects the item itself in its parent directory.
    unsafe {
        let com = CoInitializeEx(ptr::null_mut(), 2);
        // RPC_E_CHANGED_MODE means the worker already belongs to another apartment.
        ensure!(com >= 0 || com == 0x80010106u32 as i32, "files/open-failed");
        let item = ILCreateFromPathW(wide.as_ptr());
        let opened = !item.is_null() && SHOpenFolderAndSelectItems(item, 0, ptr::null(), 0) >= 0;
        if !item.is_null() {
            ILFree(item);
        }
        if com >= 0 {
            CoUninitialize();
        }
        ensure!(opened, "files/open-failed");
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub(in crate::service) fn reveal(path: &Path) -> Result<()> {
    ensure!(
        std::process::Command::new("/usr/bin/open")
            .arg("-R")
            .arg(path)
            .status()?
            .success(),
        "files/open-failed"
    );
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(in crate::service) fn reveal(path: &Path) -> Result<()> {
    image_viewer::launch(path.parent().context(INVALID)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use FileLinkOpenBehavior::*;
    use std::fs;

    #[test]
    fn preferences_never_launch_scripts_shortcuts_or_oversized_files() -> Result<()> {
        let root = tempfile::tempdir()?;
        let file = root.path().join("test");
        let action =
            |name: &str, preference| decide(Path::new(name), &fs::File::open(&file)?, preference);
        fs::write(&file, "#!/usr/bin/env python\nprint(1)")?;
        for name in ["code.py", "app.js", "run.sh", "fake.txt"] {
            assert_eq!(action(name, Auto)?, Action::Inline);
            assert_eq!(action(name, InlinePreview)?, Action::Inline);
            assert_eq!(action(name, ExternalApp)?, Action::Reveal);
        }
        fs::write(&file, "text")?;
        for name in ["link.LnK", "installer.exe", "link.url", "thing.desktop"] {
            assert_eq!(action(name, Auto)?, Action::Reveal);
            assert_eq!(action(name, ExternalApp)?, Action::Reveal);
        }
        for name in ["notes.txt", "app.ts", "config.json"] {
            assert_eq!(action(name, Auto)?, Action::Inline);
            assert_eq!(action(name, ExternalApp)?, Action::External);
        }
        assert_eq!(action("report.docx", Auto)?, Action::External);
        assert_eq!(action("report.docx", InlinePreview)?, Action::Inline);
        fs::write(&file, b"PK\x03\x04\0")?;
        assert_eq!(action("report.xlsm", InlinePreview)?, Action::Inline);
        assert_eq!(action("report.xlsm", ExternalApp)?, Action::Reveal);
        fs::File::create(&file)?.set_len(2 * 1024 * 1024 + 1)?;
        assert_eq!(action("report.xlsx", InlinePreview)?, Action::Reveal);
        assert_eq!(action("report.xlsx", Auto)?, Action::Reveal);
        assert_eq!(action("report.xlsx", ExternalApp)?, Action::External);
        fs::File::create(file.clone())?.set_len(LIMIT as u64 + 1)?;
        for preference in [InlinePreview, ExternalApp, Auto] {
            assert_eq!(action("report.pdf", preference)?, Action::Reveal);
        }
        Ok(())
    }
}

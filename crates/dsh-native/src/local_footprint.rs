use dsh_nsh_server::install;
use serde_json::{Value, json};
use std::fs;
use std::path::Path;

pub(super) fn snapshot(home: &Path) -> Value {
    let runtime = install::managed_runtime_dir(home);
    // Installation stages beside the final directory, not on the system/temp disk.
    let storage = runtime.parent().and_then(available_storage);
    let (total, available) = memory();
    json!({
        "freeStorageBytes": storage,
        "totalMemoryBytes": total,
        "availableMemoryBytes": available.filter(|&v| total.is_none_or(|max| v <= max)),
        "unpackedBytes": unpacked_bytes(home, std::env::consts::OS, std::env::consts::ARCH),
    })
}

#[cfg(not(any(target_os = "linux", target_os = "android")))]
fn memory() -> (Option<u64>, Option<u64>) {
    let Ok(mut system) = sysinfo::System::new() else {
        return (None, None);
    };
    system.refresh_memory_specifics(sysinfo::MemoryRefreshKind::nothing().with_ram());
    let total = system.total_memory();
    (
        (total > 0).then_some(total),
        (total > 0).then_some(system.available_memory()),
    )
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn memory() -> (Option<u64>, Option<u64>) {
    // sysinfo estimates MemAvailable when the kernel omits it. Keep it unknown instead.
    parse_meminfo(&fs::read_to_string("/proc/meminfo").unwrap_or_default())
}

#[cfg(any(test, target_os = "linux", target_os = "android"))]
fn parse_meminfo(info: &str) -> (Option<u64>, Option<u64>) {
    let bytes = |key: &str| {
        let value = info.lines().find_map(|line| line.strip_prefix(key))?;
        value
            .trim()
            .strip_suffix("kB")?
            .trim()
            .parse::<u64>()
            .ok()?
            .checked_mul(1024)
    };
    (
        bytes("MemTotal:").filter(|&v| v > 0),
        bytes("MemAvailable:"),
    )
}

fn available_storage(path: &Path) -> Option<u64> {
    for dir in path.ancestors() {
        match fs::symlink_metadata(dir) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Ok(_) if dir.is_dir() => return fs2::available_space(dir).ok(),
            _ => return None,
        }
    }
    None
}

// PyPI reports compressed wheel bytes, not the selected subtree's expanded size.
// Count only published payloads, never downloads, staging trees or user data.
fn unpacked_bytes(home: &Path, os: &str, arch: &str) -> Option<u64> {
    #[cfg(target_os = "ios")]
    if os == "ios" {
        let tree = dsh_nsh_server::runtime::ios_runtime_dir(home);
        if !nonempty_file(&tree.join("manifest.json"))
            || !nonempty_file(&tree.join("node_modules/@deepseek-ai/dsh/lib/bin.js"))
        {
            return None;
        }
        return payload_bytes(&tree);
    }
    let runtime = install::managed_runtime_dir(home);
    let wheel = install::platform_target_for(os, arch)
        .is_some_and(|target| nonempty_file(&runtime.join(target.binary_name)));
    let npm = runtime.join("npm");
    if !wheel
        && (npm.join(".nsh-installing").exists()
            || !nonempty_file(&npm.join("node_modules/@deepseek-ai/dsh/lib/bin.js")))
    {
        return None;
    }
    let mut size = payload_bytes(&runtime)?;
    if os == "android" {
        let glibc = install::android_glibc_dir(home);
        let spec = install::android_glibc_spec(arch)?;
        if !nonempty_file(&glibc.join(spec.loader_rel_path)) {
            return None;
        }
        size = size.checked_add(payload_bytes(&glibc)?)?;
    }
    Some(size)
}

fn nonempty_file(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.len() > 0)
}

fn payload_bytes(root: &Path) -> Option<u64> {
    if !fs::symlink_metadata(root).ok()?.is_dir() {
        return None;
    }
    let mut pending = vec![root.to_owned()];
    let mut size = 0u64;
    #[cfg(unix)]
    let mut links = std::collections::HashSet::new();
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(dir).ok()? {
            let entry = entry.ok()?;
            // DirEntry::metadata does not dereference symlinks in the Android layer.
            let meta = entry.metadata().ok()?;
            if meta.is_dir() {
                pending.push(entry.path());
            } else if meta.is_file() {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    if meta.nlink() > 1 && !links.insert((meta.dev(), meta.ino())) {
                        continue;
                    }
                }
                size = size.checked_add(meta.len())?;
            }
        }
    }
    (size > 0).then_some(size)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_install_probes_the_actual_volume_without_creating_directories() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("missing");
        let report = snapshot(&home);
        assert_eq!(report["unpackedBytes"], Value::Null);
        assert!(report["freeStorageBytes"].is_u64());
        assert!(!home.exists());
        #[cfg(windows)]
        {
            let total = report["totalMemoryBytes"].as_u64().unwrap();
            assert!(total > 0 && report["availableMemoryBytes"].as_u64().unwrap() <= total);
        }
    }

    #[test]
    fn missing_kernel_memory_is_not_inferred_from_free_pages() {
        assert_eq!(
            parse_meminfo("MemTotal: 123 kB\nMemFree: 10 kB"),
            (Some(123 * 1024), None)
        );
        assert_eq!(
            parse_meminfo("MemTotal: 0 kB\nMemAvailable: 0 kB"),
            (None, Some(0))
        );
        assert_eq!(
            parse_meminfo("MemAvailable: 18446744073709551615 kB"),
            (None, None)
        );
    }

    #[test]
    fn android_requires_both_published_layers_and_excludes_staging() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let runtime = install::managed_runtime_dir(home);
        let size = || unpacked_bytes(home, "android", "aarch64");
        fs::create_dir_all(runtime.join("lib")).unwrap();
        fs::write(runtime.join("lib/data"), b"abc").unwrap();
        fs::write(runtime.with_file_name("nsh-runtime-tmp"), b"unrelated").unwrap();
        let target = install::platform_target_for("android", "aarch64").unwrap();
        fs::write(runtime.join(target.binary_name), b"dsh").unwrap();
        assert_eq!(unpacked_bytes(home, "linux", "aarch64"), Some(6));
        assert_eq!(size(), None);
        let spec = install::android_glibc_spec("aarch64").unwrap();
        let loader = install::android_glibc_dir(home).join(spec.loader_rel_path);
        fs::create_dir_all(loader.parent().unwrap()).unwrap();
        fs::write(&loader, b"").unwrap();
        assert_eq!(size(), None);
        fs::write(&loader, b"glibc").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(home, runtime.join("cycle")).unwrap();
            fs::hard_link(&loader, loader.with_file_name("alias")).unwrap();
        }
        assert_eq!(size(), Some(11));
        fs::remove_file(runtime.join(target.binary_name)).unwrap();
        assert_eq!(size(), None);
        let entry = runtime.join("npm/node_modules/@deepseek-ai/dsh/lib/bin.js");
        fs::create_dir_all(entry.parent().unwrap()).unwrap();
        fs::write(entry, b"npm").unwrap();
        assert_eq!(size(), Some(11));
        fs::write(runtime.join("npm/.nsh-installing"), b"").unwrap();
        assert_eq!(size(), None);
    }

    #[test]
    fn unusable_install_path_is_not_reported_as_free_or_full() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("file");
        fs::write(&file, b"not a directory").unwrap();
        assert_eq!(available_storage(&file), None);
    }
}

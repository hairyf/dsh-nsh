//! The signed iOS payload is a stored manifest followed by deflated JS/data.
//! Publish a complete tree only after every member matches the manifest.
use super::DSH_VERSION;
use crate::runtime::managed::ENTRY;
use anyhow::{Result, ensure};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use zip::{CompressionMethod, ZipArchive};

const REQUIRED: &[&str] = &[
    ENTRY,
    "node_modules/@dsh-go/ohos-native/index.cjs",
    "runtime/ohos/preload.mjs",
    "runtime/ohos/process/index.mjs",
    "runtime/ohos/process/sandbox.mjs",
    "runtime/ohos/lifecycle/index.mjs",
    "runtime/ohos/capabilities/index.mjs",
    "runtime/bridge/dsh-go-bridge/lib/index.js",
    "runtime/ohos/process/child-process.mjs",
];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    schema: u32,
    node_version: String,
    dsh_version: String,
    runtime_version: String,
    files: Vec<Member>,
}

#[derive(Deserialize)]
struct Member {
    path: String,
    size: u64,
    sha256: String,
}

fn safe_path(path: &str) -> bool {
    if path.len() > 4090
        || path.contains(['\\', '\0', ':'])
        || path.split('/').any(|part| matches!(part, "" | "." | ".."))
    {
        return false;
    }
    let lower = path.to_ascii_lowercase();
    !lower.ends_with(".node")
        && !lower.ends_with(".dylib")
        && !lower.ends_with(".so")
        && !lower.contains(".so.")
}

fn manifest(archive: &mut ZipArchive<File>) -> Result<(Manifest, Vec<u8>)> {
    let mut bytes = Vec::new();
    let first = archive.by_index(0)?;
    ensure!(
        first.name_raw() == b"manifest.json"
            && first.is_file()
            && first.compression() == CompressionMethod::Stored
            && first.size() <= 16 << 20,
        "Invalid iOS archive index"
    );
    first.take((16 << 20) + 1).read_to_end(&mut bytes)?;
    let manifest: Manifest = serde_json::from_slice(&bytes)?;
    ensure!(
        manifest.schema == 1
            && manifest.node_version == "24.22.1"
            && manifest.dsh_version == DSH_VERSION
            && manifest.runtime_version.starts_with("ios-")
            && manifest.files.len() + 1 == archive.len(),
        "Incompatible iOS runtime manifest"
    );
    let mut previous = "";
    let mut total = bytes.len() as u64;
    for member in &manifest.files {
        ensure!(
            member.size <= 512 << 20 && safe_path(&member.path) && member.path.as_str() > previous,
            "Invalid iOS runtime member"
        );
        total += member.size;
        previous = &member.path;
    }
    ensure!(
        total <= i32::MAX as u64
            && REQUIRED.iter().all(|path| manifest
                .files
                .iter()
                .any(|member| member.path == *path && member.size != 0)),
        "Incomplete iOS runtime payload"
    );
    Ok((manifest, bytes))
}

fn extract(mut input: impl Read, member: &Member, target: &Path) -> Result<()> {
    fs::create_dir_all(target.parent().unwrap())?;
    let mut out = File::create_new(target)?;
    let mut digest = Sha256::new();
    let mut bytes = vec![0; 64 * 1024];
    let mut size = 0;
    while size < member.size {
        let count = (member.size - size).min(bytes.len() as u64) as usize;
        let chunk = &mut bytes[..count];
        input.read_exact(chunk)?;
        if size == 0 && count >= 4 {
            let magic = u32::from_be_bytes(chunk[..4].try_into()?);
            ensure!(
                !matches!(
                    magic,
                    0x7f454c46 | 0xfeedface | 0xcefaedfe | 0xfeedfacf | 0xcffaedfe | 0xcafebabe
                ),
                "Native iOS code must be signed in the application bundle"
            );
        }
        out.write_all(chunk)?;
        digest.update(chunk);
        size += count as u64;
    }
    ensure!(
        input.read(&mut bytes[..1])? == 0 && format!("{:x}", digest.finalize()) == member.sha256,
        "iOS runtime checksum mismatch"
    );
    Ok(())
}

#[cfg(target_os = "ios")]
pub(in crate::runtime) fn installed(root: &Path) -> bool {
    root.symlink_metadata().is_ok_and(|meta| meta.is_dir())
        && root
            .join("manifest.json")
            .symlink_metadata()
            .is_ok_and(|meta| meta.is_file() && meta.len() > 0)
        && REQUIRED.iter().all(|path| root.join(path).is_file())
}

pub(super) fn install(payload: &Path, root: &Path, progress: impl Fn(u8)) -> Result<()> {
    let base = root.parent().unwrap();
    fs::create_dir_all(base)?;
    ensure!(
        base.symlink_metadata()?.is_dir(),
        "Redirected iOS installation directory"
    );
    let lock = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(base.join("install.lock"))?;
    fs2::FileExt::lock_exclusive(&lock)?;
    let mut archive = ZipArchive::new(File::open(payload)?)?;
    let (manifest, bytes) = manifest(&mut archive)?;
    if root.symlink_metadata().is_ok_and(|meta| meta.is_dir())
        && fs::read(root.join("manifest.json")).is_ok_and(|installed| installed == bytes)
        && REQUIRED.iter().all(|path| root.join(path).is_file())
    {
        return Ok(());
    }

    // Only this install owns staging. Reclaim a previous interrupted extraction
    // while holding its lock. The live tree stays usable on any failure.
    let stage = base.join("staging");
    if stage.try_exists()? {
        fs::remove_dir_all(&stage)?;
    }
    fs::create_dir(&stage)?;
    let result = (|| {
        let mut percent = 0;
        for (index, member) in manifest.files.iter().enumerate() {
            let input = archive.by_index(index + 1)?;
            ensure!(
                input.name_raw() == format!("files/{}", member.path).as_bytes()
                    && input.size() == member.size
                    && input.is_file()
                    && input.compression() == CompressionMethod::Deflated,
                "iOS archive differs from its manifest"
            );
            extract(input, member, &stage.join(&member.path))?;
            let next = 5 + 85 * (index + 1) / manifest.files.len();
            if next != percent {
                percent = next;
                progress(percent as u8);
            }
        }
        fs::write(stage.join("manifest.json"), bytes)?;
        crate::toolchain::publish(&stage, root)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(stage);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use zip::write::SimpleFileOptions;

    fn bundle(path: &Path, version: &str, corrupt: bool) -> Result<()> {
        let mut names = REQUIRED.to_vec();
        names.sort_unstable();
        let members: Vec<_> = names
            .iter()
            .map(|name| {
                json!({
                    "path": name, "size": 2, "sha256": format!("{:x}", Sha256::digest(b"ok")),
                })
            })
            .collect();
        let manifest = json!({
            "schema": 1, "runtimeVersion": version, "nodeVersion": "24.22.1",
            "dshVersion": DSH_VERSION, "files": members,
        });
        let mut zip = zip::ZipWriter::new(File::create(path)?);
        let options = SimpleFileOptions::default();
        zip.start_file(
            "manifest.json",
            options.compression_method(CompressionMethod::Stored),
        )?;
        zip.write_all(&serde_json::to_vec(&manifest)?)?;
        for name in names {
            zip.start_file(
                format!("files/{name}"),
                options.compression_method(CompressionMethod::Deflated),
            )?;
            zip.write_all(if name == ENTRY && corrupt {
                b"xx"
            } else {
                b"ok"
            })?;
        }
        zip.finish()?;
        Ok(())
    }

    #[test]
    fn invalid_upgrade_keeps_last_verified_install_and_retry_can_repair() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path().join("ios/tree");
        let payload = dir.path().join("runtime.zip");
        bundle(&payload, "ios-first", false)?;
        install(&payload, &root, |_| {})?;
        let marker = fs::read(root.join("manifest.json"))?;
        install(&payload, &root, |_| panic!("unexpected extraction"))?;
        bundle(&payload, "ios-second", true)?;
        assert!(install(&payload, &root, |_| {}).is_err());
        assert_eq!(fs::read(root.join("manifest.json"))?, marker);
        assert_eq!(fs::read(root.join(ENTRY))?, b"ok");
        fs::remove_file(root.join(ENTRY))?;
        bundle(&payload, "ios-second", false)?;
        install(&payload, &root, |_| {})?;
        assert_ne!(fs::read(root.join("manifest.json"))?, marker);
        assert_eq!(fs::read(root.join(ENTRY))?, b"ok");
        Ok(())
    }

    #[test]
    fn ios_archive_excludes_native_code_and_paths_outside_the_tree() -> Result<()> {
        for path in [
            "../escape",
            "x//y",
            "x/./y",
            "/tmp/path",
            "a\\b",
            "x.node",
            "x.SO.2",
            "x.dylib",
        ] {
            assert!(!safe_path(path), "{path}");
        }
        let dir = tempfile::tempdir()?;
        let bytes = b"\x7fELF";
        let member = Member {
            path: "x.js".into(),
            size: 4,
            sha256: format!("{:x}", Sha256::digest(bytes)),
        };
        assert!(extract(&bytes[..], &member, &dir.path().join("x.js")).is_err());
        Ok(())
    }
}

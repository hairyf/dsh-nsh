use super::installed_package;
use anyhow::{Result, anyhow, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use cap_std::fs::Dir;
use serde_json::{Value, json};
use std::{io::Read, path::Path};

const LIMIT: u64 = 8 * 1024 * 1024;

// Resolve only a direct profile dependency. No filesystem path crosses the RPC boundary.
pub(crate) fn artifact(profile: &Path, name: &str) -> Result<Option<Value>> {
    let Some(manifest) = super::read_manifest(profile) else {
        return Ok(None);
    };
    resolve(profile, &manifest, name, true)
}

pub(crate) fn annotate(profile: &Path, rows: &mut [Value]) {
    let manifest = super::read_manifest(profile).unwrap_or_default();
    for row in rows {
        if let Some(fields) = row.as_object_mut() {
            fields.remove("dshNsh");
        }
        let Some(name) = row["name"].as_str() else {
            continue;
        };
        if let Ok(Some(extension)) = resolve(profile, &manifest, name, false) {
            row["dshNsh"] = extension;
        }
    }
}

fn declaration(package: &Value) -> Result<Option<&Value>> {
    let mut entries = [
        package.get("dshNsh"),
        package.get("dsh.nsh"),
        package.pointer("/dsh/nsh"),
    ]
    .into_iter()
    .flatten();
    let Some(entry) = entries.next() else {
        return Ok(None);
    };
    ensure!(
        entries.all(|other| other == entry),
        "Conflicting NSH declarations"
    );
    ensure!(entry.is_object(), "Invalid NSH declaration");
    Ok(Some(entry))
}

fn declared_file(mut dir: Dir, entry: &Value) -> Result<(Dir, &str)> {
    let path = entry["extension"]
        .as_str()
        .and_then(|s| s.strip_prefix("./"))
        .ok_or_else(|| anyhow!("Expected a package-relative NSH extension path"))?;
    ensure!(
        path.len() <= 512 && path.ends_with(".nshpkg"),
        "Invalid extension path"
    );
    let mut parts = path.split('/');
    let file = parts.next_back().unwrap();
    for part in parts.clone().chain([file]) {
        ensure!(
            !part.is_empty()
                && !part.ends_with(['.', ' '])
                && !part.contains([':', '\\'])
                && !part.chars().any(char::is_control),
            "Invalid extension path"
        );
    }
    for part in parts {
        ensure!(
            dir.symlink_metadata(part)?.is_dir(),
            "Invalid extension directory"
        );
        dir = dir.open_dir(part)?;
    }
    Ok((dir, file))
}

fn resolve(
    profile: &Path,
    manifest: &Value,
    name: &str,
    include_data: bool,
) -> Result<Option<Value>> {
    if !manifest["dependencies"][name].is_string() {
        return Ok(None);
    }
    let root = profile.join("node_modules").canonicalize()?;
    let Some((dir, package)) = installed_package(&root, &root, name) else {
        return Ok(None);
    };
    let dir = Dir::open_ambient_dir(dir, cap_std::ambient_authority())?;
    let declared = declaration(&package)?;
    let (parent, file) = match declared {
        Some(entry) => declared_file(dir.try_clone()?, entry)?,
        None => (dir.try_clone()?, "index.nshpkg"),
    };
    let package = match parent.symlink_metadata(file) {
        Ok(meta) => meta,
        Err(e) if declared.is_none() && e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(None);
        }
        Err(e) => return Err(e.into()),
    };
    ensure!(
        package.is_file() && (1..=LIMIT).contains(&package.len()),
        "Invalid extension artifact"
    );
    let config: Value = serde_json::from_slice(&read_file(&dir, "nsh.json", 1024 * 1024)?)?;
    let id = config["id"]
        .as_str()
        .ok_or_else(|| anyhow!("Missing nsh.json id"))?;
    ensure!(
        id.len() <= 200
            && id.contains('.')
            && !id.starts_with("dev.dshnsh.")
            && id.split('.').all(|part| {
                let mut bytes = part.bytes();
                matches!(bytes.next(), Some(b'a'..=b'z'))
                    && bytes.all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
            }),
        "Invalid nsh.json id"
    );
    let key = if let Some(entry) = declared {
        ensure!(
            entry["id"] == id,
            "NSH declaration and nsh.json id mismatch"
        );
        entry["root"]
            .as_str()
            .ok_or_else(|| anyhow!("Missing NSH root"))?
            .to_owned()
    } else {
        String::from_utf8(read_file(&dir, "root.pub", 64)?)?
            .trim()
            .to_owned()
    };
    ensure!(
        key.len() == 44 && STANDARD.decode(&key)?.len() == 32,
        "Invalid NSH root"
    );
    let mut result = json!({"id":id,"root":key});
    if include_data {
        result["data"] = STANDARD.encode(read_file(&parent, file, LIMIT)?).into();
    }
    Ok(Some(result))
}

fn read_file(dir: &Dir, name: &str, limit: u64) -> Result<Vec<u8>> {
    let meta = dir.symlink_metadata(name)?;
    ensure!(meta.is_file() && meta.len() <= limit, "Invalid {name}");
    let mut bytes = Vec::new();
    dir.open(name)?.take(limit + 1).read_to_end(&mut bytes)?;
    ensure!(
        !bytes.is_empty() && bytes.len() as u64 <= limit,
        "Invalid {name} size"
    );
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const ROOT: &str = "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=";

    fn profile() -> (tempfile::TempDir, std::path::PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("node_modules/example");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("package.json"), r#"{"name":"example"}"#).unwrap();
        fs::write(dir.join("nsh.json"), r#"{"id":"example.tools"}"#).unwrap();
        fs::write(dir.join("root.pub"), format!("{ROOT}\r\n")).unwrap();
        fs::write(dir.join("index.nshpkg"), b"signed").unwrap();
        fs::write(
            tmp.path().join("package.json"),
            r#"{"dependencies":{"example":"1"}}"#,
        )
        .unwrap();
        (tmp, dir)
    }

    #[test]
    fn package_declarations_follow_updates_and_removal() {
        let (tmp, dir) = profile();
        let entry = json!({"id":"example.tools","root":ROOT,"extension":"./lib/index.nshpkg"});
        fs::create_dir(dir.join("lib")).unwrap();
        fs::write(dir.join("lib/index.nshpkg"), b"updated").unwrap();
        fs::remove_file(dir.join("root.pub")).unwrap();
        let mut rows = [json!({"name":"example"})];
        for mut package in [
            json!({"dshNsh":entry}),
            json!({"dsh":{"nsh":entry}}),
            json!({"dsh.nsh":entry}),
            json!({"dshNsh":entry,"dsh":{"nsh":entry}}),
        ] {
            package["name"] = json!("example");
            fs::write(dir.join("package.json"), package.to_string()).unwrap();
            annotate(tmp.path(), &mut rows);
            assert_eq!(rows[0]["dshNsh"], json!({"id":"example.tools","root":ROOT}));
            assert_eq!(
                artifact(tmp.path(), "example").unwrap().unwrap()["data"],
                STANDARD.encode(b"updated")
            );
        }
        fs::write(tmp.path().join("package.json"), "{}").unwrap();
        annotate(tmp.path(), &mut rows);
        assert!(rows[0].get("dshNsh").is_none());
        assert!(artifact(tmp.path(), "example").unwrap().is_none());
    }

    #[test]
    fn invalid_declarations_never_fall_back_to_legacy_files() {
        let (tmp, dir) = profile();
        let entry = json!({"id":"example.tools","root":ROOT,"extension":"./index.nshpkg"});
        let reject = |mut package: Value| {
            package["name"] = json!("example");
            fs::write(dir.join("package.json"), package.to_string()).unwrap();
            assert!(artifact(tmp.path(), "example").is_err(), "{package}");
            let mut rows = [package];
            annotate(tmp.path(), &mut rows);
            assert!(rows[0].get("dshNsh").is_none());
        };
        reject(json!({"dshNsh":null}));
        reject(json!({"dsh":{"nsh":false}}));
        reject(json!({"dsh.nsh":{}}));
        let mut other = entry.clone();
        other["root"] = json!(STANDARD.encode([0u8; 32]));
        reject(json!({"dshNsh":entry,"dsh":{"nsh":other}}));
        for field in ["id", "root", "extension"] {
            let mut bad = entry.clone();
            bad.as_object_mut().unwrap().remove(field);
            reject(json!({"dshNsh":bad}));
        }
        for (field, value) in [("id", "other.tools"), ("root", "bad-key")] {
            let mut bad = entry.clone();
            bad[field] = json!(value);
            reject(json!({"dshNsh":bad}));
        }
        for path in [
            "index.nshpkg",
            "././index.nshpkg",
            "./../index.nshpkg",
            "./lib/../index.nshpkg",
            "./lib//index.nshpkg",
            "/index.nshpkg",
            "./C:/index.nshpkg",
            "./lib\\index.nshpkg",
            "./index.nshpkg:part.nshpkg",
            "./nsh.json",
            "./missing.nshpkg",
        ] {
            let mut bad = entry.clone();
            bad["extension"] = json!(path);
            reject(json!({"dshNsh":bad}));
        }
    }

    #[test]
    fn rejects_linked_directories_even_within_the_package() {
        let (tmp, dir) = profile();
        let package = json!({"name":"example","dshNsh":{"id":"example.tools","root":ROOT,"extension":"./lib/index.nshpkg"}});
        fs::write(dir.join("package.json"), package.to_string()).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&dir, dir.join("lib")).unwrap();
        #[cfg(windows)]
        if let Err(error) = std::os::windows::fs::symlink_dir(&dir, dir.join("lib")) {
            if error.raw_os_error() == Some(1314) {
                return;
            }
            panic!("{error}");
        }
        assert!(artifact(tmp.path(), "example").is_err());
    }

    #[test]
    fn only_the_declared_profile_artifact_is_served() {
        let (tmp, _) = profile();
        assert_eq!(
            artifact(tmp.path(), "example").unwrap().unwrap(),
            json!({"id":"example.tools","root":ROOT,"data":"c2lnbmVk"})
        );
        let mut rows = [json!({"name":"example"})];
        annotate(tmp.path(), &mut rows);
        assert_eq!(rows[0]["dshNsh"], json!({"id":"example.tools","root":ROOT}));
        fs::write(tmp.path().join("package.json"), "{}").unwrap();
        assert!(artifact(tmp.path(), "example").unwrap().is_none());
    }

    #[test]
    fn packages_without_an_extension_are_skipped() {
        let (tmp, dir) = profile();
        fs::remove_file(dir.join("index.nshpkg")).unwrap();
        assert!(artifact(tmp.path(), "example").unwrap().is_none());
    }

    #[test]
    fn invalid_packages_are_neither_advertised_nor_served() {
        for (name, content) in [
            ("nsh.json", "{"),
            ("nsh.json", r#"{"id":"../other"}"#),
            ("nsh.json", r#"{"id":"single"}"#),
            ("nsh.json", r#"{"id":"example.1bad"}"#),
            ("nsh.json", r#"{"id":"example.Bad"}"#),
            ("nsh.json", r#"{"id":"dev.dshnsh.app"}"#),
            ("root.pub", "bad-key"),
            ("index.nshpkg", ""),
        ] {
            let (tmp, dir) = profile();
            fs::write(dir.join(name), content).unwrap();
            assert!(artifact(tmp.path(), "example").is_err());
            let mut rows = [json!({"name":"example"})];
            annotate(tmp.path(), &mut rows);
            assert!(rows[0].get("dshNsh").is_none());
        }
    }

    #[test]
    fn oversized_files_are_rejected() {
        for (name, limit) in [
            ("nsh.json", 1024 * 1024),
            ("root.pub", 64),
            ("index.nshpkg", LIMIT),
        ] {
            let (tmp, dir) = profile();
            fs::OpenOptions::new()
                .write(true)
                .open(dir.join(name))
                .unwrap()
                .set_len(limit + 1)
                .unwrap();
            assert!(artifact(tmp.path(), "example").is_err());
        }
    }

    #[test]
    fn symlinks_cannot_supply_any_extension_file() {
        for name in ["nsh.json", "root.pub", "index.nshpkg"] {
            let (tmp, dir) = profile();
            let target = tmp.path().join(name);
            fs::rename(dir.join(name), &target).unwrap();
            #[cfg(unix)]
            std::os::unix::fs::symlink(target, dir.join(name)).unwrap();
            #[cfg(windows)]
            if let Err(error) = std::os::windows::fs::symlink_file(target, dir.join(name)) {
                if error.raw_os_error() == Some(1314) {
                    return; // Windows requires Developer Mode or the symlink privilege.
                }
                panic!("{error}");
            }
            assert!(artifact(tmp.path(), "example").is_err());
        }
    }
}

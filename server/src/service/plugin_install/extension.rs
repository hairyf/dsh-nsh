use super::installed_package;
use anyhow::{Result, anyhow, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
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
    let Some(manifest) = super::read_manifest(profile) else {
        return;
    };
    for row in rows {
        let Some(name) = row["name"].as_str() else {
            continue;
        };
        if let Ok(Some(extension)) = resolve(profile, &manifest, name, false) {
            row["dshNsh"] = extension;
        }
    }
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
    let Some(metadata) = package.get("dshNsh") else {
        return Ok(None);
    };
    let id = metadata["id"]
        .as_str()
        .ok_or_else(|| anyhow!("Missing dshNsh.id"))?;
    let key = metadata["root"]
        .as_str()
        .ok_or_else(|| anyhow!("Missing dshNsh.root"))?;
    ensure!(
        id.len() <= 200 && key.len() <= 64 && metadata["extension"] == "./client/index.nshpkg",
        "Invalid dshNsh manifest"
    );
    let mut result = json!({"id":id,"root":key});
    if include_data {
        let client = dir.join("client");
        let path = client.join("index.nshpkg");
        ensure!(
            client.symlink_metadata()?.is_dir()
                && path.symlink_metadata()?.is_file()
                && path.canonicalize()?.starts_with(&dir),
            "Invalid extension path"
        );
        let mut bytes = Vec::new();
        std::fs::File::open(path)?
            .take(LIMIT + 1)
            .read_to_end(&mut bytes)?;
        ensure!(
            !bytes.is_empty() && bytes.len() as u64 <= LIMIT,
            "Invalid extension size"
        );
        result["data"] = STANDARD.encode(bytes).into();
    }
    Ok(Some(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn only_the_declared_profile_artifact_is_served() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("node_modules/example");
        fs::create_dir_all(dir.join("client")).unwrap();
        let manifest = json!({"name":"example","dshNsh":{"id":"example.tools","root":"abc","extension":"./client/index.nshpkg"}});
        fs::write(dir.join("package.json"), manifest.to_string()).unwrap();
        fs::write(dir.join("client/index.nshpkg"), b"signed").unwrap();
        assert!(artifact(tmp.path(), "example").unwrap().is_none());
        fs::write(
            tmp.path().join("package.json"),
            r#"{"dependencies":{"example":"1"}}"#,
        )
        .unwrap();
        assert_eq!(
            artifact(tmp.path(), "example").unwrap().unwrap()["data"],
            "c2lnbmVk"
        );
        let mut rows = [json!({"name":"example"})];
        annotate(tmp.path(), &mut rows);
        assert_eq!(rows[0]["dshNsh"]["id"], "example.tools");
        assert!(rows[0]["dshNsh"].get("data").is_none());
        fs::write(
            dir.join("package.json"),
            manifest
                .to_string()
                .replace("./client/index.nshpkg", "../secret"),
        )
        .unwrap();
        assert!(artifact(tmp.path(), "example").is_err());
    }
}

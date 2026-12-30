use base64::{Engine, engine::general_purpose::STANDARD};
use extension_trust::{Grant, HOST, change, check, directory, read, reserved, trust};
use nsh_core::prelude::*;
use nsh_core::{DialogButton, DialogButtonStyle};
use nsh_package::{ApiVersion, PublicKey};
use sha2::{Digest, Sha256};
use std::path::Path;

fn candidate(
    dir: &Path,
    package: String,
    id: &str,
    root: &str,
    bytes: &[u8],
) -> Result<(Grant, String), String> {
    if package.is_empty()
        || package.len() > 214
        || !package
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"@._~-/".contains(&b))
        || id.len() > 200
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b))
        || reserved(id)
    {
        return Err("Invalid or reserved publisher identity".into());
    }
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../../nsh.json")).map_err(|e| e.to_string())?;
    let project = PublicKey::from_base64(
        config["extensions"]["roots"][0]
            .as_str()
            .ok_or("No project root")?,
    )
    .map_err(|e| e.to_string())?;
    let key = PublicKey::from_base64(root).map_err(|e| e.to_string())?;
    let certified = project == key;
    let mut verifier = trust(dir, &[project])?;
    if !certified {
        verifier.add_root(key);
    }
    let verified = verifier.verify(bytes, "").map_err(|e| e.to_string())?;
    if certified {
        let registry: serde_json::Value =
            serde_json::from_str(include_str!("../../../plugins/developers/verified.json"))
                .map_err(|e| e.to_string())?;
        let record = &registry[id];
        let release = PublicKey::from_base64(
            record["releaseKey"]
                .as_str()
                .ok_or("Unknown certified extension")?,
        )
        .map_err(|e| e.to_string())?;
        if record["package"] != package || release.id() != verified.key_id {
            return Err("Developer registration mismatch".into());
        }
    } else {
        // The supplied root must itself certify the package, even if the project could verify it.
        trust(dir, &[key])?
            .verify(bytes, "")
            .map_err(|e| e.to_string())?;
    }
    let ext = verified.extension.ok_or("Expected an NSH extension")?;
    if verified.app.id != id || ext.host != HOST || !ApiVersion::new(1, 0).accepts(ext.api) {
        return Err("Extension ID, host or API mismatch".into());
    }
    let grant = Grant {
        package,
        root: key.to_base64(),
        certified,
        revoked: false,
    };
    check(&read(dir)?, id, &grant)?;
    let fingerprint = format!(
        "{:x}",
        Sha256::digest(STANDARD.decode(&grant.root).map_err(|e| e.to_string())?)
    );
    Ok((grant, fingerprint))
}

pub async fn approve(
    package: String,
    id: String,
    root: String,
    data: String,
    zh: bool,
) -> Result<Vec<u8>, String> {
    let dir = directory()?;
    if data.len() > 12 * 1024 * 1024 {
        return Err("Extension is too large".into());
    }
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    let (grant, fingerprint) = candidate(dir, package, &id, &root, &bytes)?;
    let status = match (grant.certified, zh) {
        (true, true) => "✓ DSH NSH 认证开发者",
        (true, false) => "✓ DSH NSH verified developer",
        (false, true) => "社区开发者 · 未认证",
        (false, false) => "Unverified community developer",
    };
    let prompt = if zh {
        "允许此发布者的扩展在本机与应用共享运行环境，访问应用数据和权限。"
    } else {
        "Allow this publisher’s extension to run in the app on this device with access to app data and permissions."
    };
    let title = if zh {
        "安装本机扩展？"
    } else {
        "Install on this device?"
    };
    let answer = nsh_core::element::dialog(AlertDialogRequest {
        id: 0,
        title: Some(title.into()),
        message: Some(format!(
            "{status}\nnpm · {}\nID · {id}\nSHA-256\n{fingerprint}\n\n{prompt}",
            grant.package
        )),
        buttons: vec![
            DialogButton {
                text: if zh { "取消" } else { "Cancel" }.into(),
                style: DialogButtonStyle::Cancel,
            },
            DialogButton {
                text: if zh {
                    "信任并安装"
                } else {
                    "Trust and install"
                }
                .into(),
                style: DialogButtonStyle::Default,
            },
        ],
        sheet: false,
        cancelable: true,
        input: None,
    })
    .await;
    if answer.index != 1 {
        return Ok(Vec::new());
    }
    change(dir, &id, Some(grant))?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use nsh_package::{App, Contents, Extension, SecretKey, build, certify};

    #[test]
    fn candidate_checks_identity_before_prompt_and_does_not_grant() {
        let dir = tempfile::tempdir().unwrap();
        let root = SecretKey::generate().unwrap();
        let release = SecretKey::generate().unwrap();
        let id = "org.example.sample";
        let cert = certify(&root, &release.public(), &[id.into()], 0, u64::MAX);
        let contents = Contents::new(
            App {
                id: id.into(),
                name: "example".into(),
                version: "1.0.0".into(),
                build: 1,
            },
            "export default () => {};",
        )
        .extension(Extension::new(HOST, ApiVersion::new(1, 0)));
        let mut bytes = build(&contents, &release, &cert).unwrap();
        let key = root.public().to_base64();
        let inspect = |id: &str, key: &str, bytes: &[u8]| {
            candidate(dir.path(), "example".into(), id, key, bytes)
        };
        let (binding, fingerprint) = inspect(id, &key, &bytes).unwrap();
        assert_eq!(fingerprint.len(), 64);
        assert!(fingerprint.starts_with(&root.public().id()));
        assert!(!binding.certified);
        assert!(inspect("org.example.other", &key, &bytes).is_err());
        assert!(inspect(id, &release.public().to_base64(), &bytes).is_err());
        *bytes.last_mut().unwrap() ^= 1;
        assert!(inspect(id, &key, &bytes).is_err());
        assert!(read(dir.path()).unwrap().is_empty());
    }
}

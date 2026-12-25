use super::*;

#[test]
fn explicit_external_and_disabled_settings_always_suppress_launch() {
    assert!(allow_launch(None).is_ok());
    for (path, kind) in [
        ("off", "disabled"),
        ("/external", "external"),
        ("", "external"),
    ] {
        assert!(
            allow_launch(Some(path.into()))
                .unwrap_err()
                .to_string()
                .starts_with(&format!("gateway/{kind}:"))
        );
    }
}

#[test]
fn private_host_lease_preserves_foreign_descriptors_and_trust() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("agent-host");
    private_dir(&root).unwrap();
    private_dir(&root).unwrap();
    let lease = reserve(&root).unwrap();
    assert!(reserve(&root).is_err());
    drop(lease);
    let path = root.join("host.json");
    for data in [
        json!({"pid":1}),
        json!({"owner":"dsh-nsh-pairing","pid":std::process::id()}),
    ] {
        fs::write(&path, data.to_string()).unwrap();
        assert!(reserve(&root).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), data.to_string());
    }
    let bundle = Bundle::extract(&root).unwrap();
    let dir = bundle.0.clone();
    for (name, bytes) in BUNDLE {
        assert_eq!(fs::read(dir.join(name)).unwrap(), *bytes);
    }
    drop(bundle);
    assert!(!dir.exists());
    assert!(path.exists());
}

#[cfg(unix)]
#[test]
fn never_repair_an_existing_shared_directory() {
    use std::os::unix::fs::PermissionsExt;
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("agent-host");
    fs::create_dir(&root).unwrap();
    fs::set_permissions(&root, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(private_dir(&root).is_err());
    assert_eq!(root.metadata().unwrap().permissions().mode() & 0o777, 0o755);
}

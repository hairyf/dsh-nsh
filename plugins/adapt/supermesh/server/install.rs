use semver::Version;
use std::{fs, io, path::Path};

pub(in crate::service) fn configure_install(
    args: &mut Vec<String>,
    spec: &str,
    profile: &Path,
    pnpm: Option<&Version>,
) {
    // pnpm 11.26 fixed negated --allow-build selectors (#14067).
    if !pnpm.is_some_and(|v| v >= &Version::new(11, 26, 0))
        || crate::service::plugin_install::package_name_of_spec(spec).as_deref()
            != Some("dsh-supermesh")
    {
        return;
    }

    // Match DSH Desktop's policy for the Feishu SDK's transitive dependency.
    // Let pnpm merge the decision, preserving explicit user choices on retry.
    let undecided = match fs::read_to_string(profile.join("pnpm-workspace.yaml")) {
        Ok(settings) => settings
            .lines()
            .filter(|line| line.contains("protobufjs"))
            .all(|line| line.trim() == "protobufjs: set this to true or false"),
        Err(err) => err.kind() == io::ErrorKind::NotFound,
    };
    if undecided {
        args.push("--allow-build=!protobufjs".into());
    }
}

#[test]
fn deny_only_undecided_protobufjs_builds_on_supported_pnpm() {
    let profile = tempfile::tempdir().unwrap();
    let workspace = profile.path().join("pnpm-workspace.yaml");
    let install = |spec, version| {
        let mut args = Vec::new();
        configure_install(&mut args, spec, profile.path(), Some(&version));
        args
    };
    let spec = "dsh-supermesh@0.1.0-alpha.11";
    let denied = ["--allow-build=!protobufjs"];
    assert_eq!(install(spec, Version::new(11, 26, 0)), denied);
    assert!(install(spec, Version::new(11, 25, 0)).is_empty());
    for other in [
        "dsh-supermesh-extra",
        "github:org/dsh-supermesh",
        "./dsh-supermesh",
    ] {
        assert!(install(other, Version::new(12, 8, 1)).is_empty());
    }
    let retry = || install("dsh-supermesh", Version::new(12, 8, 1));
    for decision in ["true", "false"] {
        fs::write(
            &workspace,
            format!("allowBuilds:\n  protobufjs: {decision}\n"),
        )
        .unwrap();
        assert!(retry().is_empty());
    }
    fs::write(
        workspace,
        "allowBuilds:\n  other: false\n  protobufjs: set this to true or false\n",
    )
    .unwrap();
    assert_eq!(retry(), denied);
}

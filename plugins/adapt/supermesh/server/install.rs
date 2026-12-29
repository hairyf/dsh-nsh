use semver::Version;
use std::{fs, io, path::Path};

// The published alpha.12 reads workspace.status() and workspace.path while
// synchronizing repositories. DSH 0.4 stores directories on environments.
pub(super) fn incompatible_version(name: &str, version: &str, runtime: &Version) -> bool {
    name == "dsh-supermesh"
        && runtime
            .cmp_precedence(&Version::parse("0.4.0-rc.1").unwrap())
            .is_ge()
        && Version::parse(version).is_ok_and(|v| {
            v.cmp_precedence(&Version::parse("0.1.0-alpha.12").unwrap())
                .is_le()
        })
}

#[test]
fn missing_workspace_status_overrides_the_declared_peer_range() {
    let mut plugin = serde_json::json!({"name":"dsh-supermesh", "version":"0.1.0-alpha.12",
        "peerDependencies":{"@deepseek-ai/dsh-llm":">=0.3.0-rc.1 <0.4.0"}});
    assert_eq!(
        crate::service::compatible(&plugin, "0.3.0-rc.2"),
        Some(true)
    );
    assert_eq!(
        crate::service::compatible(&plugin, "0.4.0-rc.1"),
        Some(false)
    );
    plugin["version"] = "0.1.0-alpha.13".into();
    assert_eq!(
        crate::service::compatible(&plugin, "0.4.0-rc.1"),
        Some(true)
    );
}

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

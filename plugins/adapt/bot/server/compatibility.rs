use semver::Version;

// Older builds declare wildcard peers but call sessionController.page(),
// replaced by events() in DSH 0.4.0-rc.1.
pub(super) fn incompatible_version(name: &str, version: &str, runtime: &Version) -> bool {
    name == "ds-bot"
        && runtime
            .cmp_precedence(&Version::parse("0.4.0-rc.1").unwrap())
            .is_ge()
        && Version::parse(version).is_ok_and(|v| {
            v.cmp_precedence(&Version::parse("0.5.0-alpha.1").unwrap())
                .is_lt()
        })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[tokio::test]
    async fn old_wildcard_peer_is_disabled_before_the_host_loads_it() -> anyhow::Result<()> {
        let home = tempfile::tempdir()?;
        let profile = home.path();
        let plugin = profile.join("node_modules/ds-bot");
        std::fs::create_dir_all(&plugin)?;
        let old = json!({"name":"ds-bot", "version":"0.4.9", "dsh":{"bundle":{}},
            "peerDependencies":{"@deepseek-ai/dsh-api-session-controller":"*"}});
        std::fs::write(plugin.join("package.json"), old.to_string())?;
        let path = profile.join("package.json");
        let mut manifest = json!({"dependencies":{"ds-bot":"0.4.9"},
            "dsh":{"profile":{"bundles":["ds-bot", "other"]}}});
        std::fs::write(&path, manifest.to_string())?;
        crate::plugin_guard::disable_incompatible(profile, "0.4.0-rc.1").await?;
        manifest["dsh"]["profile"]["bundles"] = json!(["other"]);
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&std::fs::read(path)?)?,
            manifest
        );
        assert_eq!(
            crate::plugin_guard::incompatible(profile, "0.4.0")?,
            ["ds-bot"]
        );
        assert!(!super::incompatible_version(
            "ds-bot",
            "0.4.9",
            &semver::Version::parse("0.4.0-beta.2")?
        ));
        for version in ["0.5.0-alpha.1", "0.5.0-beta.1", "0.5.0"] {
            assert!(!super::incompatible_version(
                "ds-bot",
                version,
                &semver::Version::new(0, 4, 0)
            ));
        }
        Ok(())
    }
}

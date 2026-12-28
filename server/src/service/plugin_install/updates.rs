use super::{DshConnection, DshNshService, INSPECT_TIMEOUT, encode_registry_name, pinned_package};
use crate::service::require_str;
use anyhow::{Result, anyhow, ensure};
use semver::Version;
use serde_json::{Value, json};
use std::time::Duration;
use tokio::time::timeout;

// The Host owns the package source, installation transaction and rollback. Its
// compatibility verdict includes exemptions, which are not valid update offers.
fn candidate(list: &Value, exemptions: &Value, name: &str, installed: &str) -> Option<String> {
    if list["status"] != "listed" || list["installed"] != installed {
        return None;
    }
    let installed = Version::parse(installed).ok()?;
    let excluded = exemptions["exemptions"].as_object()?;
    list["versions"]
        .as_array()?
        .iter()
        .filter_map(|entry| {
            let raw = entry["version"].as_str()?;
            let version = Version::parse(raw).ok()?;
            (entry["bundle"] == true
                && entry.get("incompatible").is_none()
                && entry.get("deprecated").is_none()
                && version.cmp_precedence(&installed).is_gt()
                && !excluded.contains_key(&format!("{name}@{raw}")))
            .then_some(version)
        })
        .max_by(Version::cmp_precedence)
        .map(|v| v.to_string())
}

fn github_repository(manifest: &Value) -> Option<String> {
    let repository = &manifest["repository"];
    let raw = repository["url"].as_str().or_else(|| repository.as_str())?;
    let path = [
        "git+https://github.com/",
        "https://github.com/",
        "git://github.com/",
        "git+ssh://git@github.com/",
        "git@github.com:",
        "github:",
    ]
    .iter()
    .find_map(|prefix| raw.strip_prefix(prefix))
    .unwrap_or(raw)
    .trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let (owner, repo) = path.split_once('/')?;
    [owner, repo]
        .iter()
        .all(|s| {
            !matches!(*s, "" | "." | "..")
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
        .then(|| path.to_owned())
}

#[cfg(test)]
mod tests {
    use super::super::compatible;
    use super::*;

    #[test]
    fn dsh_prerelease_ranges_and_manifest_precedence() {
        let engine = "0.3.0-rc.2";
        for (range, expected) in [
            ("^0.3.0-rc.1", true),
            ("^0.2.0-rc.1", false),
            ("^0.3.0", false),
            (">=0.2.2-rc.5", true),
            ("0.3.x", true),
            ("*", true),
            ("^0.4.0-rc.1", false),
        ] {
            let package =
                json!({"engines":{"dsh":range},"peerDependencies":{"@deepseek-ai/dsh":"0.1.0"}});
            assert_eq!(compatible(&package, engine), Some(expected), "{range}");
        }
        let peers =
            json!({"peerDependencies":{"@deepseek-ai/dsh":"*","@deepseek-ai/dsh-web":"^0.4.0"}});
        assert_eq!(compatible(&peers, engine), Some(false));
        assert_eq!(
            compatible(&json!({"engines":{"dsh":"invalid range"}}), engine),
            None
        );
        assert_eq!(compatible(&peers, "unknown"), None);
    }

    #[test]
    fn offer_highest_newer_compatible_bundle_without_exemptions() {
        let list = json!({"status":"listed", "installed":"1.0.0", "versions":[
            {"version":"2.0.0", "bundle":true, "incompatible":{"runtimeVersion":"0.3.0-rc.2"}},
            {"version":"1.9.0", "bundle":true, "deprecated":"old"},
            {"version":"1.8.0", "bundle":false},
            {"version":"1.7.0", "bundle":true},
            {"version":"1.1.0", "bundle":true},
            {"version":"1.5.0", "bundle":true}
        ]});
        let exclusions = json!({"exemptions":{"pkg@1.7.0":["0.3.0-rc.2"]}});
        assert_eq!(
            candidate(&list, &exclusions, "pkg", "1.0.0").as_deref(),
            Some("1.5.0")
        );
        assert!(candidate(&list, &exclusions, "pkg", "1.1.0").is_none());
        let list = json!({"status":"listed", "installed":"1.0.0", "versions":[
            {"version":"1.0.0+build", "bundle":true},
            {"version":"2.0.0", "bundle":true, "incompatible":{}},
            {"version":"0.9.0", "bundle":true}
        ]});
        assert!(candidate(&list, &exclusions, "pkg", "1.0.0").is_none());
    }

    #[test]
    fn release_repository_is_a_github_project() {
        let manifest = json!({"repository":{"url":"git+https://github.com/user/project.git"}});
        assert_eq!(
            github_repository(&manifest).as_deref(),
            Some("user/project")
        );
        for raw in [
            "https://example.org/o/r",
            "https://github.com.evil/o/r",
            "a/../b",
            "./r",
            "a/b?ref=c",
        ] {
            assert!(github_repository(&json!({"repository":raw})).is_none());
        }
    }

    #[tokio::test]
    async fn recover_missing_remote_dependency_and_verify_selection() -> Result<()> {
        use axum::{
            Json, Router,
            http::StatusCode,
            routing::{get, post},
        };
        use std::sync::{Arc, Mutex};
        for (enabled, fail_target, fail_restore) in [
            (false, false, false),
            (true, true, false),
            (false, true, true),
        ] {
            let installed = Arc::new(Mutex::new(Vec::<Value>::new()));
            let rows = installed.clone();
            let app = Router::new().route("/", get(|| async {
                (StatusCode::SEE_OTHER, [("set-cookie", "dsh-auth-test=local; Path=/")], "")
            })).route("/api/{*method}", post(move |Json(body): Json<Value>| {
                let rows = rows.clone();
                async move {
                    let args = &body["payload"]["args"];
                    let value = match body["method"].as_str().unwrap() {
                        "pluginManager/listBundles" => json!(*rows.lock().unwrap()),
                        "pluginManager/installBundle" => {
                            let expected = &args["options"]["expected"];
                            assert_eq!(expected["name"], "pkg");
                            assert_eq!(args["options"]["enabled"], enabled);
                            let version = expected["version"].as_str().unwrap();
                            assert_eq!(args["spec"], format!("pkg@{version}"));
                            if (version == "2.0.0" && fail_target) || fail_restore {
                                json!({"application":"failed","stage":"install"})
                            } else {
                                rows.lock().unwrap().push(json!({"name":"pkg","installed":true,"version":version,"enabled":enabled}));
                                json!({"application":"failed","stage":"enable","error":{"code":"operation-error",
                                    "diagnostic":"dsh: profile reload requires the root Include entry"}})
                            }
                        }
                        _ => panic!("unexpected Host request"),
                    };
                    Json(json!({"rpcId":body["rpcId"], "result":{"ok":true,"value":value}}))
                }
            }));
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
            let addr = listener.local_addr()?;
            let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            let conn = DshConnection::connect(&format!("http://{addr}"), "test", true).await?;
            let before = json!({"name":"pkg","version":"1.0.0","enabled":enabled});
            let result = recover_remote_update(&conn, &before, &json!({"version":"2.0.0"})).await;
            task.abort();
            if fail_restore {
                assert!(result.unwrap_err().to_string().contains("restore-failed"));
            } else if fail_target {
                assert!(
                    result
                        .unwrap_err()
                        .to_string()
                        .contains("restored pkg@1.0.0")
                );
            } else {
                assert_eq!(result?["application"], "restart-required");
            }
        }
        Ok(())
    }
}

async fn read_host(conn: &DshConnection, endpoint: &str, args: Value) -> Result<Value> {
    Ok(timeout(Duration::from_secs(30), conn.rpc_call(endpoint, args)).await??)
}

fn missing_root(result: &Value) -> bool {
    result["application"] == "failed"
        && result["error"]["code"] == "operation-error"
        && result["error"]["diagnostic"] == "dsh: profile reload requires the root Include entry"
}

async fn installed_bundle(conn: &DshConnection, name: &str) -> Result<Option<Value>> {
    let list = read_host(
        conn,
        "pluginManager/listBundles",
        json!({"options":{"names":[name]}}),
    )
    .await?;
    let rows = list
        .as_array()
        .ok_or_else(|| anyhow!("plugins/invalid-inventory"))?;
    Ok(rows
        .iter()
        .find(|b| b["name"] == name && b["installed"] == true)
        .cloned())
}

// On packaged Hosts a reload can fail after the profile has been written.
// Recover only that known failure, on the original connection, and only when
// the readback confirms which part of the transaction was committed.
async fn recover_remote_update(
    conn: &DshConnection,
    before: &Value,
    params: &Value,
) -> Result<Value> {
    let name = require_str(before, "name")?;
    let current = require_str(before, "version")?;
    let target = require_str(params, "version")?;
    let enabled = before["enabled"]
        .as_bool()
        .ok_or_else(|| anyhow!("plugins/invalid-inventory"))?;
    let mut installed = installed_bundle(conn, &name).await?;
    if let Some(row) = &installed {
        ensure!(row["version"] == current, "plugins/changed-during-recovery");
        // A selected bundle can fail while stopping, before removal. Put
        // back its original selection without replacing it or retrying removal.
        if enabled && row["enabled"] == false && row["error"].is_null() {
            read_host(
                conn,
                "pluginManager/setBundleEnabled",
                json!({"name":name,"enabled":true}),
            )
            .await?;
            installed = installed_bundle(conn, &name).await?;
        }
        ensure!(
            installed.is_some_and(|b| b["version"] == current && b["enabled"] == enabled),
            "plugins/restore-failed: {name}@{current}"
        );
        return Err(anyhow!(
            "plugins/update-failed: {name}@{current} retained, restart DSH"
        ));
    }
    // Never replay a lost reply. Only restore the prior version after a
    // definite rejection of the new version and a second empty inventory.
    for version in [&target, &current] {
        let args = json!({"spec":format!("{name}@{version}"), "options":{
            "registry":params["registry"], "saveExact":true, "enabled":enabled,
            "expected":{"name":name,"version":version}
        }});
        let result = timeout(
            Duration::from_secs(30 * 60),
            conn.rpc_call("pluginManager/installBundle", args),
        )
        .await??;
        let Some(after) = installed_bundle(conn, &name).await? else {
            ensure!(
                result["application"] == "failed",
                "plugins/unconfirmed-install: {name}@{version}"
            );
            continue;
        };
        ensure!(
            after["version"] == *version && after["enabled"] == enabled,
            "plugins/unexpected-recovery-result: {name}@{version}"
        );
        if version == &current {
            return Err(anyhow!("plugins/update-failed: restored {name}@{current}"));
        }
        ensure!(
            after["error"].is_null(),
            "plugins/recovery-failed: {name}@{version}"
        );
        if missing_root(&result) && result["stage"] == "enable" {
            return Ok(json!({"application":"restart-required","restartReason":"plugin-updated"}));
        }
        return Ok(result);
    }
    Err(anyhow!("plugins/restore-failed: {name}@{current}"))
}

impl DshNshService {
    pub(in crate::service) async fn plugin_update(
        &self,
        conn: &DshConnection,
        action: &str,
        params: &Value,
        remote: bool,
    ) -> Result<Value> {
        let name = require_str(params, "name")?;
        let current = require_str(params, "current")?;
        ensure!(
            pinned_package(&format!("{name}@{current}")).is_some(),
            "plugins/invalid-package"
        );
        let listing = read_host(
            conn,
            "pluginManager/listBundles",
            json!({
                "options": {"names": [&name, "@deepseek-ai/dsh-base"]}
            }),
        )
        .await?;
        let items = listing
            .as_array()
            .ok_or_else(|| anyhow!("plugins/invalid-inventory"))?;
        let bundle = items
            .iter()
            .find(|b| {
                b["name"] == name
                    && b["version"] == current
                    && b["installed"] == true
                    && b["update"] == "registry"
            })
            .ok_or_else(|| anyhow!("plugins/stale-update"))?;
        // A paired computer owns its runtime. The local runtime can have a
        // completely different version, or might never have been started.
        let engine = if remote {
            items
                .iter()
                .find(|b| {
                    b["name"] == "@deepseek-ai/dsh-base" && b["availability"] == "installation"
                })
                .and_then(|b| b["version"].as_str())
                .map(str::to_owned)
        } else {
            self.runtime.status().dsh_version
        }
        .ok_or_else(|| anyhow!("plugins/unknown-engine"))?;
        ensure!(
            super::parse_runtime_version(&engine).is_some(),
            "plugins/unknown-engine"
        );
        let exemptions = read_host(conn, "pluginManager/listVersionExemptions", json!({})).await?;
        if action == "plugins/checkUpdate" || action == "plugins/update" {
            let list = timeout(
                Duration::from_secs(180),
                conn.rpc_call(
                    "pluginManager/listVersions",
                    json!({"name":name,"options":{}}),
                ),
            )
            .await??;
            ensure!(list["status"] == "listed", "plugins/version-check-failed");
            let target = candidate(&list, &exemptions, &name, &current);
            if action == "plugins/checkUpdate" {
                return Ok(match target {
                    Some(version) => {
                        json!({"name":name,"current":current,"engine":engine,"version":version,"registry":list["registry"]})
                    }
                    None => Value::Null,
                });
            }
            ensure!(
                target.is_some()
                    && target.as_deref() == params["version"].as_str()
                    && list["registry"] == params["registry"],
                "plugins/stale-update"
            );
        }
        let version = require_str(params, "version")?;
        ensure!(
            params["engine"] == engine
                && Version::parse(&version)?
                    .cmp_precedence(&Version::parse(&current)?)
                    .is_gt()
                && exemptions["exemptions"]
                    .as_object()
                    .is_some_and(|map| !map.contains_key(&format!("{name}@{version}"))),
            "plugins/stale-update"
        );
        if action == "plugins/release" {
            return self
                .plugin_release(conn, &name, &version, &params["registry"])
                .await;
        }
        let request_id = require_str(params, "requestId")?;
        if !remote {
            // The packaged 0.3.0-rc.2 Host can fail its HMR reload *after*
            // removing the old package. Use the DSH CLI's locked, in-place
            // replacement with compatibility checks and exact version pinning.
            let profile = self.runtime.status().profile;
            let install = json!({"spec":format!("{name}@{version}"), "saveExact":true,
                "registry":params["registry"], "engine":engine});
            return self
                .install_plugin(conn, &profile, &install, Some(bundle))
                .await;
        }
        let options = json!({"registry":params["registry"],"requestId":request_id});
        let args = json!({"name":name,"version":version,"options":options});
        // updateBundle verifies the exact target again before any removal,
        // preserves the previous enabled state, and restores on install failure.
        let mut change = timeout(
            Duration::from_secs(30 * 60),
            conn.rpc_call("pluginManager/updateBundle", args),
        )
        .await??;
        let result = change["result"].take();
        if change["step"] == "remove"
            && change["from"] == current
            && change["to"] == version
            && missing_root(&result)
        {
            return recover_remote_update(conn, bundle, params)
                .await
                .map_err(|err| anyhow!("Remote plugin update failed: {err}"));
        }
        if matches!(
            change["restore"]["application"].as_str(),
            Some("failed" | "cancelled")
        ) {
            return Err(anyhow!(
                "plugins/restore-failed: {name}@{current}: {}",
                change["restore"]["error"]["diagnostic"]
                    .as_str()
                    .unwrap_or("installation failed")
            ));
        }
        ensure!(
            result["application"].is_string(),
            "plugins/invalid-update-result"
        );
        if !matches!(result["application"].as_str(), Some("failed" | "cancelled")) {
            ensure!(
                change["step"] == "install" && change["to"] == version && change["from"] == current,
                "plugins/unexpected-update-result"
            );
        }
        Ok(result)
    }

    async fn plugin_release(
        &self,
        conn: &DshConnection,
        name: &str,
        version: &str,
        registry: &Value,
    ) -> Result<Value> {
        // Do not send private package names to npm or access arbitrary registry URLs.
        let registry = if registry.is_null() {
            read_host(conn, "pluginManager/registries", json!({})).await?["resolved"].clone()
        } else {
            registry.clone()
        };
        let origin = registry.as_str().unwrap_or_default().trim_end_matches('/');
        if !matches!(
            origin,
            "https://registry.npmjs.org" | "https://registry.npmmirror.com"
        ) {
            return Ok(json!(""));
        }
        let client = crate::environment::client(&self.dsh_home, reqwest::Client::builder())
            .timeout(INSPECT_TIMEOUT)
            .user_agent("dsh-nsh")
            .build()?;
        let url = format!("{origin}/{}/{version}", encode_registry_name(name));
        let manifest: Value = client
            .get(url)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        ensure!(
            manifest["name"] == name && manifest["version"] == version,
            "plugins/unexpected-package"
        );
        let Some(repo) = github_repository(&manifest) else {
            return Ok(json!(""));
        };
        let short = name.rsplit('/').next().unwrap_or(name);
        let mut tags = vec![
            format!("v{version}"),
            version.to_owned(),
            format!("{name}@{version}"),
        ];
        if short != name {
            tags.push(format!("{short}@{version}"));
        }
        for tag in tags {
            let url = format!(
                "https://api.github.com/repos/{repo}/releases/tags/{}",
                tag.replace('/', "%2F")
            );
            let response = client.get(url).send().await?;
            if response.status() == reqwest::StatusCode::NOT_FOUND {
                continue;
            }
            let release: Value = response.error_for_status()?.json().await?;
            if release["tag_name"] == tag && release["draft"] != true {
                return Ok(json!(release["body"].as_str().unwrap_or_default()));
            }
        }
        Ok(json!(""))
    }
}

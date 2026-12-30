//! NSH owns the UI. Apply this last, including in safe mode, without editing the user's profile.
use anyhow::Result;
use std::{path::Path, process::Command};

const MODULE: &[u8] = include_bytes!("../../../plugins/internal/api-only/index.mjs");
const PATCH: &[u8] = include_bytes!("../../../plugins/internal/api-only/cordis.patch.yml");

pub(super) fn configure(cmd: &mut Command, home: &Path, profile: &str) -> Result<()> {
    let dir = home.join("profiles").join(profile).join(".nsh/api-only");
    let patch = dir.join("cordis.patch.yml");
    crate::store::write_atomic(&dir.join("index.mjs"), MODULE, true)?;
    crate::store::write_atomic(&patch, PATCH, true)?;
    cmd.arg("--patch").arg(patch);
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "launches real DSH in an isolated home with normal and safe profiles"]
async fn api_without_browser_routes() -> Result<()> {
    use super::RuntimeSupervisor;
    use crate::connection::DshConnection;
    use reqwest::{Client, StatusCode, header::COOKIE, redirect::Policy};

    let home = tempfile::tempdir()?;
    // Reproduce an interrupted DSH takeover before authentication registers its URL.
    let lock = home.path().join(".credentials.yaml.lock");
    std::fs::write(&lock, "2147483647\n")?;
    let claim = home
        .path()
        .join(".credentials.yaml.lock.takeover-4225294e0b1c4799");
    std::fs::File::create(&claim)?
        .set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(180))?;
    let runtime = RuntimeSupervisor::new(home.path().into(), "nsh".into(), 0);
    let http = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .build()?;
    for safe in [false, true] {
        let host = runtime.ensure_started(safe, |_, _, _| {}).await?;
        assert!(!claim.exists());
        let conn = DshConnection::connect(&host.base_url, &host.launch_token, false).await?;
        conn.list_sessions().await?;
        let _mux = conn.open_mux().await?;
        for path in ["/", "/index.html", "/plugins/connection/client.js"] {
            let response = http
                .get(format!("{}{path}", host.base_url))
                .header(COOKIE, &conn.cookie)
                .send()
                .await?;
            assert_eq!(
                response.status(),
                StatusCode::NOT_FOUND,
                "{path}, safe={safe}"
            );
        }
        runtime.stop()?;
    }
    Ok(())
}

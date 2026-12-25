use anyhow::{Context, Result, ensure};
use dsh_nsh_server::service::DshNshService;
use serde_json::json;
use std::time::Duration;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "uses installed DSH and Node with isolated desktop and mobile homes; no model call"]
async fn desktop_mobile_session_roundtrip() -> Result<()> {
    let desktop = tempfile::tempdir()?;
    let phone = tempfile::tempdir()?;
    let host = DshNshService::new(desktop.path().into(), "nsh".into(), 0)?;
    let mobile = DshNshService::new(phone.path().into(), "nsh".into(), 0)?;
    host.ensure_dsh_connected(false)
        .await
        .context("start isolated DSH")?;
    let created = host
        .dispatch(
            "sessions/create",
            json!({"backend":"dsh","cwd":desktop.path()}),
        )
        .await?;
    let id = created["id"].as_str().context("session id")?;
    host.dispatch("remote/gatewayStart", json!({}))
        .await
        .context("start gateway")?;
    let state = host.dispatch("remote/gatewayPair", json!({})).await?;
    let link = state["pairing"]["link"].as_str().context("pair link")?;

    let addr = format!("127.0.0.1:{}", state["port"]);
    let mut local = url::Url::parse(link)?;
    let args: Vec<_> = local
        .query_pairs()
        .filter(|(k, _)| k != "a")
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    local
        .query_pairs_mut()
        .clear()
        .extend_pairs(args)
        .append_pair("a", &addr);
    let err = mobile
        .dispatch("remote/pairComputer", json!({"link":local.as_str()}))
        .await
        .unwrap_err();
    ensure!(
        err.to_string().contains("approval-required"),
        "expected pending approval: {err}"
    );
    let state = host.dispatch("remote/gatewayStatus", json!({})).await?;
    let device = &state["devices"][0]["id"];
    let saved = mobile.dispatch("remote/computers", json!({})).await?;
    let pc = saved[0]["id"].as_str().context("saved computer")?;
    let allowed = host
        .dispatch(
            "remote/gatewaySessionAccess",
            json!({"id":device,"enabled":true}),
        )
        .await?;
    ensure!(allowed["devices"][0]["sessionAccess"] == true);
    ensure!(
        !allowed
            .to_string()
            .contains(&host.runtime.launch_token().unwrap())
    );
    mobile
        .dispatch("remote/connectComputer", json!({"id":pc}))
        .await
        .context("reconnect approved phone")?;
    let rows = mobile.dispatch("sessions/list", json!({})).await?;
    ensure!(
        rows.as_array().unwrap().iter().any(|row| row["id"] == id),
        "desktop session not synced"
    );
    let snapshot = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        loop {
            match mobile
                .dispatch("sessions/get", json!({"sessionId":id}))
                .await
            {
                Err(e) if e.to_string().contains("session/snapshot-pending") => {
                    tokio::time::sleep(std::time::Duration::from_millis(50)).await
                }
                result => break result,
            }
        }
    })
    .await
    .context("desktop snapshot timeout")??;
    ensure!(
        snapshot["sessionId"] == id && snapshot["backend"] == "dsh",
        "wrong session snapshot"
    );
    let image = desktop.path().join("screenshot.png");
    let bytes = b"\x89PNG\r\n\x1a\n\xff\x00\r\n--binary";
    std::fs::write(&image, bytes)?;
    let expected = host
        .dispatch(
            "files/image",
            json!({"cwd":desktop.path(),"path":"screenshot.png","sessionId":id}),
        )
        .await?;
    for path in [
        image.to_string_lossy().replace("\\", "/"),
        "screenshot.png".to_owned(),
    ] {
        let result = mobile
            .dispatch("files/image", json!({"sessionId":id,"path":path}))
            .await?;
        ensure!(result == expected, "remote image differs");
    }
    ensure!(
        mobile
            .dispatch(
                "files/image",
                json!({"sessionId":id,"cwd":phone.path(),"path":"../outside.png"})
            )
            .await
            .is_err()
    );
    let created_mobile = mobile
        .dispatch(
            "sessions/create",
            json!({"backend":"dsh","cwd":desktop.path()}),
        )
        .await?;
    let remote_id = created_mobile["id"].as_str().context("mobile session id")?;
    let rows = host.dispatch("sessions/list", json!({})).await?;
    ensure!(
        rows.as_array()
            .unwrap()
            .iter()
            .any(|row| row["id"] == remote_id),
        "mobile session not synced"
    );
    host.dispatch(
        "remote/gatewaySessionAccess",
        json!({"id":device,"enabled":false}),
    )
    .await?;
    tokio::time::timeout(Duration::from_secs(3), async {
        while mobile.runtime_status().connected {
            tokio::task::yield_now().await;
        }
    })
    .await
    .context("revocation did not disconnect")?;
    ensure!(
        mobile
            .dispatch("remote/connectComputer", json!({"id":pc}))
            .await
            .unwrap_err()
            .to_string()
            .contains("approval-required")
    );
    host.stop_dsh().await?;
    Ok(())
}

use anyhow::{Context, Result, ensure};
use dsh_nsh_server::service::DshNshService;
use serde_json::json;
use std::time::Duration;

async fn account_ready(service: &DshNshService) -> Result<serde_json::Value> {
    tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            let state = service.dispatch("remote/accountStatus", json!({})).await?;
            if state["busy"].is_null() {
                ensure!(
                    state["error"].is_null(),
                    "account error: {}",
                    state["error"]
                );
                return Ok(state);
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .context("account timeout")?
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "isolated DSH, Node and local DSH Remote v1 test server, no model call"]
async fn remote_account_session_roundtrip() -> Result<()> {
    let server = std::env::var("NSH_TEST_REMOTE_URL")?;
    ensure!(url::Url::parse(&server)?.host_str() == Some("127.0.0.1"));
    let desktop = tempfile::tempdir()?;
    let phone = tempfile::tempdir()?;
    let host = DshNshService::new(desktop.path().into(), "nsh".into(), 0)?;
    let mobile = DshNshService::new(phone.path().into(), "nsh".into(), 0)?;
    host.ensure_dsh_connected(false).await?;
    let created = host
        .dispatch("sessions/create", json!({"cwd":desktop.path()}))
        .await?;
    for (service, hosting) in [(&host, true), (&mobile, false)] {
        service
            .dispatch(
                "remote/accountLogin",
                json!({"serverUrl":server, "host":hosting,
            "email":std::env::var("NSH_TEST_REMOTE_EMAIL")?,
            "password":std::env::var("NSH_TEST_REMOTE_PASSWORD")?}),
            )
            .await?;
        let status = account_ready(service).await?;
        ensure!(status["signedIn"] == true && status["hosting"] == hosting);
        ensure!(!status.to_string().contains("privateKey"));
        if hosting {
            ensure!(status["online"] == true);
        }
    }
    let directory = account_ready(&mobile).await?;
    let row = directory["hosts"]
        .as_array()
        .context("hosts")?
        .iter()
        .find(|item| {
            item["online"] == true
                && item["clientVersion"]
                    .as_str()
                    .is_some_and(|s| s.contains("+dsh-nsh."))
        })
        .context("online NSH host")?;
    let request = json!({"deviceId":row["deviceId"], "membershipId":row["membershipId"]});
    let mut stale = request.clone();
    stale["membershipId"] = json!("stale");
    ensure!(
        mobile
            .dispatch("remote/accountConnect", stale)
            .await
            .is_err()
    );
    let error = mobile
        .dispatch("remote/accountConnect", request.clone())
        .await
        .unwrap_err();
    ensure!(error.to_string().contains("approval-required"));
    let devices = host.dispatch("remote/gatewayStatus", json!({})).await?;
    let id = &devices["devices"][0]["id"];
    ensure!(id.is_string() && devices["devices"][0]["sessionAccess"] == false);
    host.dispatch(
        "remote/gatewaySessionAccess",
        json!({"id":id,"enabled":true}),
    )
    .await?;
    let session = mobile.dispatch("remote/accountConnect", request).await?;
    ensure!(session["computer"]["connected"] == true);
    host.dispatch("remote/accountRefresh", json!({})).await?;
    account_ready(&host).await?;
    let rows = mobile.dispatch("sessions/list", json!({})).await?;
    ensure!(
        rows.as_array()
            .context("session list")?
            .iter()
            .any(|row| row["id"] == created["id"])
    );
    host.dispatch(
        "remote/gatewaySessionAccess",
        json!({"id":id,"enabled":false}),
    )
    .await?;
    tokio::time::timeout(Duration::from_secs(3), async {
        while mobile.runtime_status().connected {
            tokio::task::yield_now().await;
        }
    })
    .await
    .context("revocation did not disconnect")?;
    for service in [&mobile, &host] {
        service.dispatch("remote/accountLogout", json!({})).await?;
        ensure!(account_ready(service).await?["signedIn"] == false);
    }
    ensure!(host.dispatch("remote/gatewayStatus", json!({})).await?["devices"] == json!([]));
    host.stop_dsh().await?;
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TransportMode {
    Lan,
    CustomTunnel,
    Iroh,
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "uses installed DSH and Node with isolated desktop and mobile homes; no model call"]
async fn desktop_mobile_session_roundtrip() -> Result<()> {
    roundtrip(TransportMode::Lan).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "isolated local TCP tunnel, real desktop and phone services, no model call"]
async fn custom_tunnel_session_roundtrip() -> Result<()> {
    roundtrip(TransportMode::CustomTunnel).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "isolated iroh P2P/relay tunnel, real desktop and phone services, no model call"]
async fn iroh_tunnel_session_roundtrip() -> Result<()> {
    roundtrip(TransportMode::Iroh).await
}

async fn roundtrip(mode: TransportMode) -> Result<()> {
    let desktop = tempfile::tempdir()?;
    let phone = tempfile::tempdir()?;
    let host = DshNshService::new(desktop.path().into(), "nsh".into(), 0)?;
    let mobile = DshNshService::new(phone.path().into(), "nsh".into(), 0)?;
    host.ensure_dsh_connected(false)
        .await
        .context("start isolated DSH")?;
    let created = host
        .dispatch("sessions/create", json!({"cwd":desktop.path()}))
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
    match mode {
        TransportMode::Lan => {}
        TransportMode::CustomTunnel => {
            let port = state["tunnel"]["localPort"]
                .as_u64()
                .context("tunnel port")?;
            let url = format!("tcp://127.0.0.1:{port}");
            let ready = start_tunnel(&host, json!({"mode":"custom", "url":url})).await?;
            local = url::Url::parse(ready["pairing"]["link"].as_str().context("tunnel link")?)?;
            ensure!(local.query_pairs().any(|(k, v)| k == "t" && v == url));
            ensure!(!local.query_pairs().any(|(k, _)| k == "a" || k == "r"));
        }
        TransportMode::Iroh => {
            let ready = start_tunnel(&host, json!({"mode":"iroh"})).await?;
            let url = ready["url"].as_str().context("iroh url")?;
            ensure!(url.starts_with("iroh://") && url.len() == 71);
            local = url::Url::parse(ready["pairing"]["link"].as_str().context("iroh link")?)?;
            ensure!(local.query_pairs().any(|(k, v)| k == "t" && v == url));
            ensure!(!local.query_pairs().any(|(k, _)| k == "a" || k == "r"));
        }
    }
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
    if mode != TransportMode::Lan {
        let connected = host.dispatch("remote/gatewayStatus", json!({})).await?;
        ensure!(connected["devices"][0]["path"] == "tunnel");
    }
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
        .dispatch("sessions/create", json!({"cwd":desktop.path()}))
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

async fn start_tunnel(
    host: &DshNshService,
    params: serde_json::Value,
) -> Result<serde_json::Value> {
    let mut state = host.dispatch("remote/gatewayTunnel", params).await?;
    loop {
        let tunnel = &state["tunnel"];
        match tunnel["status"].as_str() {
            Some("ready") => return Ok(tunnel.clone()),
            Some("starting" | "downloading" | "verifying") => (),
            _ => anyhow::bail!("tunnel unavailable: {}", tunnel["error"]),
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        state = host.dispatch("remote/gatewayStatus", json!({})).await?;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "downloads cloudflared and opens an isolated Quick Tunnel without DSH or session grants"]
async fn quick_tunnel_pair_and_stop() -> Result<()> {
    let desktop = tempfile::tempdir()?;
    let phone = tempfile::tempdir()?;
    let host = DshNshService::new(desktop.path().into(), "nsh".into(), 0)?;
    let mobile = DshNshService::new(phone.path().into(), "nsh".into(), 0)?;
    host.dispatch("remote/gatewayStart", json!({})).await?;
    let tunnel = start_tunnel(&host, json!({"mode":"quick"})).await?;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(40);
    loop {
        let error = mobile
            .dispatch(
                "remote/pairComputer",
                json!({"link":tunnel["pairing"]["link"]}),
            )
            .await
            .unwrap_err();
        if error.to_string().contains("approval-required") {
            break;
        }
        ensure!(
            tokio::time::Instant::now() < deadline,
            "pairing failed: {error}"
        );
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    let saved = mobile.dispatch("remote/computers", json!({})).await?;
    ensure!(saved[0]["addresses"][0] == tunnel["url"]);
    let state = host
        .dispatch("remote/gatewayTunnel", json!({"mode":"stop"}))
        .await?;
    ensure!(state["tunnel"]["status"] == "off" && state["tunnel"]["pairing"].is_null());
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "opens an isolated iroh P2P/relay endpoint and pairs real desktop & mobile services without DSH"]
async fn iroh_pair_and_stop() -> Result<()> {
    let desktop = tempfile::tempdir()?;
    let phone = tempfile::tempdir()?;
    let host = DshNshService::new(desktop.path().into(), "nsh".into(), 0)?;
    let mobile = DshNshService::new(phone.path().into(), "nsh".into(), 0)?;
    host.dispatch("remote/gatewayStart", json!({})).await?;
    let tunnel = start_tunnel(&host, json!({"mode":"iroh"})).await?;
    let url = tunnel["url"].as_str().context("iroh url")?;
    ensure!(url.starts_with("iroh://") && url.len() == 71);
    let link = tunnel["pairing"]["link"].as_str().context("iroh link")?;
    let local = format!("tcp://127.0.0.1:{}", tunnel["localPort"]);
    let custom = start_tunnel(&host, json!({"mode":"custom", "url":local})).await?;
    let routes = host.dispatch("remote/gatewayStatus", json!({})).await?;
    ensure!(routes["tunnels"]["custom"] == custom);
    ensure!(routes["tunnels"]["iroh"]["status"] == "ready");
    ensure!(routes["pairing"]["expires"] == tunnel["pairing"]["expires"]);
    ensure!(routes["tunnels"]["quick"]["status"] == "off");
    let stopped = host
        .dispatch(
            "remote/gatewayTunnel",
            json!({"mode":"stop", "target":"custom"}),
        )
        .await?;
    ensure!(stopped["tunnels"]["custom"]["status"] == "off");
    ensure!(stopped["tunnels"]["iroh"]["status"] == "ready");
    ensure!(stopped["pairing"] == routes["pairing"]);
    // The original iroh code must still work after another channel started and stopped.
    let error = mobile
        .dispatch("remote/pairComputer", json!({"link": link}))
        .await
        .unwrap_err();
    ensure!(
        error.to_string().contains("approval-required"),
        "expected pending approval over iroh: {error}"
    );
    let saved = mobile.dispatch("remote/computers", json!({})).await?;
    let hints = url::Url::parse(link)?
        .query_pairs()
        .find(|(key, _)| key == "i")
        .context("iroh path hints")?
        .1
        .into_owned();
    ensure!(saved[0]["addresses"][0] == format!("{url}?via={hints}"));
    let desktop_state = host.dispatch("remote/gatewayStatus", json!({})).await?;
    // A pending grant closes the stream, so path can already be null here.
    ensure!(desktop_state["devices"][0]["sessionAccess"] == false);
    let state = host
        .dispatch(
            "remote/gatewayTunnel",
            json!({"mode":"stop", "target":"iroh"}),
        )
        .await?;
    ensure!(state["tunnel"]["status"] == "off" && state["tunnel"]["pairing"].is_null());
    Ok(())
}

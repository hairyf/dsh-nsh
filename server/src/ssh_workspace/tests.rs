use super::*;
use axum::{
    Json, Router,
    routing::{get, post},
};
use std::sync::atomic::{AtomicUsize, Ordering};

fn sample_host(address: &str) -> RemoteHost {
    RemoteHost {
        id: "ssh-test".into(),
        name: "test".into(),
        kind: "ssh".into(),
        address: address.into(),
        port: 22,
        username: Some("dev".into()),
        fingerprint: None,
        relay_url: None,
        has_dsh: false,
        connected: false,
        latency_ms: None,
    }
}

#[test]
fn accepts_aliases_and_ipv6_but_never_command_options() {
    for address in ["devbox", "192.168.1.5", "2001:db8::1"] {
        assert!(validate_host(&sample_host(address)).is_ok(), "{address}");
    }
    for bad in ["-oProxyCommand=evil", "host with space", "", "host;rm"] {
        assert!(validate_host(&sample_host(bad)).is_err(), "{bad}");
    }
}

#[tokio::test]
async fn rejects_stale_or_unbound_targets() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let service = DshNshService::new(tmp.path().into(), "test".into(), 0)?;
    let ws = Workspace::default();
    service
        .dispatch(
            "remote/save",
            json!({
                "id": "ssh-test",
                "name": "test",
                "kind": "ssh",
                "address": "devbox.example",
                "port": 22,
                "username": "dev"
            }),
        )
        .await
        .unwrap();
    let err = ws
        .dispatch(
            &service,
            "open",
            json!({"hostId":"ssh-test","path":"/","endpoint":"other"}),
        )
        .await
        .unwrap_err();
    assert!(err.to_string().contains("host-changed"));
    assert!(
        ws.dispatch(
            &service,
            "read",
            json!({"connectionId":"stale","path":"Cargo.toml"})
        )
        .await
        .is_err()
    );
    assert!(
        ws.dispatch(&service, "transfer", json!({"connectionId":"stale"}))
            .await
            .is_err()
    );
    assert!(
        service
            .dispatch("sshWorkspace/open", json!({}))
            .await
            .is_err()
    );
    Ok(())
}

#[tokio::test]
async fn upload_rejects_a_local_directory_before_contacting_the_server() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let service = DshNshService::new(tmp.path().into(), "test".into(), 0)?;
    let err = Workspace::default()
        .dispatch(
            &service,
            "upload",
            json!({"connectionId":"unconnected", "path":"folder", "local":tmp.path()}),
        )
        .await
        .unwrap_err();
    assert_eq!(err.to_string(), "local-not-file");
    Ok(())
}

#[tokio::test]
async fn status_skips_a_busy_connection_without_waiting() -> Result<()> {
    use futures_util::FutureExt;

    let tmp = tempfile::tempdir()?;
    let service = DshNshService::new(tmp.path().into(), "test".into(), 0)?;
    let ws = Workspace::default();
    let channel = Arc::new(Mutex::new(None));
    ws.0.lock().await.insert("busy".into(), channel.clone());
    let _guard = channel.lock().await;
    let reply = ws
        .dispatch(&service, "status", json!({"connectionId":"busy"}))
        .now_or_never()
        .context("status waited for an in-flight request")??;
    assert_eq!(reply, json!({"busy":true}));
    Ok(())
}

#[tokio::test]
async fn ops_call_times_round_trip_and_surfaces_errors_without_python() -> Result<()> {
    let calls = Arc::new(AtomicUsize::new(0));
    let counter = calls.clone();
    let app = Router::new()
        .route(
            "/",
            get(|| async {
                (
                    axum::http::StatusCode::SEE_OTHER,
                    [("set-cookie", "dsh-auth-test=local; Path=/")],
                    "",
                )
            }),
        )
        .route(
            OPS_API,
            post(move |Json(req): Json<Value>| {
                let n = counter.fetch_add(1, Ordering::SeqCst);
                async move {
                    if req["op"] == "status" && n == 0 {
                        tokio::time::sleep(Duration::from_millis(45)).await;
                        return Json(json!({"ok": true, "value": {"ok": true}}));
                    }
                    Json(json!({"ok": false, "error": "rejected"}))
                }
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let conn = DshConnection::connect(&format!("http://{addr}"), "test", true).await?;

    let started = Instant::now();
    let ok = call_ops(&conn, "ssh-test", "/srv", "status", json!({})).await?;
    assert_eq!(ok, json!({"ok": true}));
    assert!(started.elapsed() >= Duration::from_millis(40));

    let err = call_ops(&conn, "ssh-test", "/srv", "status", json!({}))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("rejected"), "{err}");
    task.abort();
    Ok(())
}

#[test]
fn password_validation_rejects_control_characters_and_oversize_secrets() {
    let mut good = json!({"password": "secret-password"});
    assert_eq!(
        password::take(&mut good).unwrap().unwrap().as_str(),
        "secret-password"
    );
    assert!(good["password"].is_null());

    for bad in [
        json!({"password": ""}),
        json!({"password": "line\nbreak"}),
        json!({"password": "x".repeat(1024)}),
        json!({"password": 123}),
    ] {
        let mut copy = bad;
        assert!(password::take(&mut copy).is_err());
    }
}

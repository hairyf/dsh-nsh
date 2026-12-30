#[tokio::test]
async fn openssh_sftp_workspace() -> Result<()> {
    let Some(server) = std::env::var_os("NSH_TEST_SFTP_SERVER") else {
        return Ok(());
    };
    let dir = tempfile::tempdir()?;
    let mut cmd = Command::new(&server);
    #[cfg(windows)]
    if let Some(usr) = Path::new(&server).ancestors().nth(3) {
        let path = std::env::var_os("PATH").unwrap_or_default();
        cmd.env(
            "PATH",
            std::env::join_paths(std::env::split_paths(&path).chain([usr.join("bin")]))?,
        );
    }
    cmd.current_dir(dir.path());
    let channel = sftp::Channel::start(cmd, "~").await?;
    assert_eq!(channel.home, channel.root);
    channel.call("mkdir", &json!({"path":"demo"})).await?;
    let path = "demo/example.txt";
    let create = json!({"path":path,"text":"example\n文本","version":null});
    let version = channel.call("write", &create).await?;
    assert!(channel.call("write", &create).await.is_err());
    assert_eq!(
        channel.call("list", &json!({"path":"demo"})).await?["entries"][0]["path"],
        path
    );
    assert_eq!(channel.call("read", &create).await?["text"], create["text"]);
    assert_eq!(
        channel.call("search", &json!({"query":"文本"})).await?["matches"][0]["line"],
        2
    );
    let update = json!({"path":path,"version":version["version"],"text":"updated"});
    let latest = channel.call("write", &update).await?;
    assert!(
        channel
            .call("write", &update)
            .await
            .unwrap_err()
            .to_string()
            .starts_with("conflict:")
    );
    assert!(channel.call("delete", &update).await.is_err());
    assert!(channel.call("list", &json!({"path":"../"})).await.is_err());
    assert!(
        channel
            .call("delete", &json!({"path":"demo"}))
            .await
            .is_err()
    );
    channel
        .call("rename", &json!({"path":path,"to":"next.txt"}))
        .await?;
    channel
        .call(
            "delete",
            &json!({"path":"next.txt","version":latest["version"]}),
        )
        .await?;
    channel.call("delete", &json!({"path":"demo"})).await?;
    assert_eq!(std::fs::read_dir(dir.path())?.count(), 0);
    let source = tempfile::tempdir()?;
    let dest = tempfile::tempdir()?;
    let nested = source.path().join("repo");
    std::fs::create_dir_all(nested.join("empty"))?;
    let bytes = vec![0xa5; 128 * 1024 + 1];
    std::fs::write(nested.join("file.bin"), &bytes)?;
    let channel = Arc::new(channel);
    let manager = transfer::Manager::default();
    let run = async |args: Value| {
        let transfer = manager.call(channel.clone(), "transferStart", &args)?;
        loop {
            tokio::time::sleep(Duration::from_millis(40)).await;
            let state = manager.call(channel.clone(), "transferStatus", &transfer)?;
            if state["state"] != "running" {
                return Ok::<Value, anyhow::Error>(state);
            }
        }
    };
    let mut upload = json!({"direction":"upload","localPath":nested,"remotePath":""});
    let result = run(upload.clone()).await?;
    assert_eq!(result["state"], "done", "{result}");
    assert_eq!(result["done"], bytes.len());
    let conflict = run(upload.clone()).await?;
    assert_eq!(conflict["state"], "conflict");
    upload["version"] = conflict["version"].clone();
    let result = run(upload).await?;
    assert_eq!(result["state"], "done", "{result}");
    let result =
        run(json!({"direction":"download","localPath":dest.path(),"remotePath":"repo"})).await?;
    assert_eq!(result["state"], "done", "{result}");
    assert_eq!(std::fs::read(dest.path().join("repo/file.bin"))?, bytes);
    assert!(dest.path().join("repo/empty").is_dir());
    let pending = manager.call(
        channel.clone(),
        "transferStart",
        &json!({"direction":"download","localPath":dest.path(),"remotePath":"repo/file.bin"}),
    )?;
    manager.call(channel.clone(), "transferCancel", &pending)?;
    while manager.call(channel.clone(), "transferStatus", &pending)?["state"] == "running" {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(std::fs::read_dir(dest.path())?.count(), 1);
    Ok(())
}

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
        service
            .dispatch("sshWorkspace/open", json!({}))
            .await
            .is_err()
    );
    Ok(())
}

#[tokio::test]
async fn status_skips_a_busy_connection_without_waiting() -> Result<()> {
    use futures_util::FutureExt;

    let tmp = tempfile::tempdir()?;
    let service = DshNshService::new(tmp.path().into(), "test".into(), 0)?;
    let ws = Workspace::default();
    let channel = Arc::new(Mutex::new(None));
    ws.connections
        .lock()
        .await
        .insert("busy".into(), channel.clone());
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

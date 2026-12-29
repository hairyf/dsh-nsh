use super::*;
fn fixture() -> RemoteHost {
    RemoteHost {
        id: "ssh-test".into(),
        kind: "ssh".into(),
        name: "Fixture".into(),
        username: Some("fixture".into()),
        address: "127.0.0.1".into(),
        port: 49772,
        fingerprint: None,
        relay_url: None,
        has_dsh: false,
        connected: false,
        latency_ms: None,
    }
}

#[test]
fn password_is_consumed_only_for_explicit_single_prompt_login() -> Result<()> {
    let mut request = json!({"password":"  temporary test value  "});
    assert_eq!(
        password::take(&mut request)?.as_deref().map(String::as_str),
        Some("  temporary test value  ")
    );
    assert!(request["password"].is_null());
    assert!(password::take(&mut json!({}))?.is_none());
    for invalid in [
        json!(1),
        json!(""),
        json!("one\ntwo"),
        json!("\u{0}"),
        json!("x".repeat(1024)),
    ] {
        assert!(password::take(&mut json!({"password":invalid})).is_err());
    }
    for mode in [true, false] {
        let cmd = ssh_command(&fixture(), None, mode)?;
        let args: Vec<_> = cmd
            .as_std()
            .get_args()
            .map(|arg| arg.to_str().unwrap())
            .collect();
        assert!(args.contains(&"StrictHostKeyChecking=yes"));
        assert!(args.contains(&"ServerAliveInterval=10"));
        assert!(args.contains(&"ServerAliveCountMax=6"));
        assert!(REQUEST_TIMEOUT > Duration::from_secs(60));
        assert_eq!(args.contains(&"BatchMode=yes"), !mode);
        assert_eq!(args.contains(&"BatchMode=no"), mode);
        assert_eq!(args.contains(&"NumberOfPasswordPrompts=1"), mode);
        assert_eq!(args.contains(&"PreferredAuthentications=password"), mode);
        assert_eq!(args.contains(&"PubkeyAuthentication=no"), mode);
    }
    Ok(())
}

#[test]
fn host_confirmation_never_offers_credentials() -> Result<()> {
    let cmd = ssh_base(&fixture(), None, Auth::VerifyHost)?;
    let args: Vec<_> = cmd
        .as_std()
        .get_args()
        .map(|s| s.to_str().unwrap())
        .collect();
    for flag in [
        "StrictHostKeyChecking=ask",
        "PreferredAuthentications=none",
        "IdentityAgent=none",
        "-nN",
        "UpdateHostKeys=no",
    ] {
        assert!(args.contains(&flag), "{flag}");
    }
    Ok(())
}

#[test]
fn host_confirmation_matches_the_original_fingerprint_only() -> Result<()> {
    // Consecutive slashes must survive Node's argv path normalization on Windows and Unix.
    let fingerprint = format!("SHA256:{}8", "/".repeat(42));
    let question = format!(
        "The authenticity of host 'localhost' can't be established.\nED25519 key fingerprint is {fingerprint}.\nThis key is not known by any other names.\nAre you sure you want to continue connecting (yes/no/[fingerprint])? "
    );
    for (prompt, expected, reply) in [
        (&*question, "", "no"),
        (&*question, "SHA256:different", "no"),
        (&*question, &fingerprint, &*fingerprint),
        ("fixture@localhost's password: ", &fingerprint, ""),
        (
            "Are you sure you want to continue connecting (yes/no)? ",
            &fingerprint,
            "",
        ),
    ] {
        let dir = tempfile::tempdir()?;
        let script = dir.path().join("verify.cjs");
        std::fs::write(&script, include_bytes!("../runtime/host-key.cjs"))?;
        let path = script.to_string_lossy().replace('\\', "/");
        let output = crate::install::background_command("node")
            .env("NODE_OPTIONS", format!("--require=\"{path}\""))
            .arg(prompt)
            .env("NSH_TRUST_FINGERPRINT", expected)
            .output()?;
        assert_eq!(String::from_utf8(output.stdout)?.trim(), reply);
        assert_eq!(output.status.success(), !reply.is_empty());
        if !reply.is_empty() {
            assert_eq!(
                std::fs::read_to_string(dir.path().join("prompt"))?,
                format!("ED25519 {fingerprint}")
            );
        }
    }
    Ok(())
}

#[tokio::test]
#[ignore = "requires an isolated loopback server and its expected SHA256 host fingerprint"]
async fn host_key_loopback() -> Result<()> {
    let mut host = fixture();
    host.port = std::env::var("DSH_SSH_FIXTURE_PORT")?.parse()?;
    let key = std::env::var("DSH_SSH_FIXTURE_HOSTKEY")?;
    let node = which::which("node")?;
    let dir = tempfile::tempdir()?;
    let file = dir.path().join("config");
    let known = dir.path().join("known");
    std::fs::write(
        &file,
        format!(
            "Host *\n UserKnownHostsFile \"{}\"\n GlobalKnownHostsFile none\n IdentitiesOnly yes\n IdentityFile none\n IdentityAgent none\n",
            known.to_string_lossy().replace('\\', "/")
        ),
    )?;
    let verify = |expected| host_key::verify(&host, Some(&file), &node, expected);
    let command = |password| ssh_command(&host, Some(&file), password);
    for password in [false, true] {
        let mut cmd = command(password)?;
        cmd.env("SSH_ASKPASS_REQUIRE", "never");
        let failure = Connection::start(cmd, "~")
            .await
            .err()
            .context("expected unknown key")?;
        assert_eq!(failure.downcast_ref::<&str>(), Some(&host_key::UNAVAILABLE));
    }
    let challenge = verify(None).await?;
    assert_eq!(challenge.split_once(' ').unwrap().1, key);
    let mismatch = "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    assert_eq!(
        verify(Some(mismatch)).await.unwrap_err().to_string(),
        "ssh/host-key-changed"
    );
    assert!(!known.exists());
    verify(Some(&key)).await?;
    assert!(!std::fs::read(&known)?.is_empty());
    let diagnostic = Connection::start(command(false)?, "~")
        .await
        .err()
        .context("expected auth rejection")?
        .to_string();
    assert!(diagnostic.contains("Permission denied"), "{diagnostic}");
    Ok(())
}

#[test]
fn accepts_aliases_and_ipv6_but_never_command_options() {
    let mut host = fixture();
    for endpoint in ["my-dev", "::1", "localhost", "dev.example.org"] {
        host.address = endpoint.into();
        assert!(ssh_command(&host, None, false).is_ok());
    }
    for invalid in ["", "-V", "a@b", "x\nfoo", "x;pwd", "a b"] {
        host.address = invalid.into();
        assert!(ssh_command(&host, None, false).is_err());
    }
    host.address = "localhost".into();
    host.username = Some("-F".into());
    assert!(ssh_command(&host, None, false).is_err());
}

#[tokio::test]
async fn rejects_stale_or_unbound_targets() {
    let home = tempfile::tempdir().unwrap();
    let service = DshNshService::new(home.path().to_owned(), "nsh".into(), 0).unwrap();
    let ws = Workspace::default();
    service
        .dispatch("remote/save", json!(fixture()))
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
}

#[tokio::test]
async fn status_skips_a_busy_connection_without_waiting() -> Result<()> {
    use futures_util::FutureExt;

    let ws = Workspace::default();
    let channel = Arc::new(Mutex::new(None));
    ws.0.lock().await.insert("busy".into(), channel.clone());
    let _guard = channel.lock().await;
    let reply = ws
        .request("status", &mut json!({"connectionId":"busy"}))
        .now_or_never()
        .context("status waited for an in-flight request")??;
    assert_eq!(reply, json!({"busy":true}));
    Ok(())
}

#[tokio::test]
async fn status_times_only_a_complete_successful_round_trip() -> Result<()> {
    // A local stdio peer delays the frame terminator and supplies a bogus
    // measurement. The next two requests exercise an agent error and EOF.
    let peer = r#"
import json, sys, time
stream = sys.stdin.buffer
assert json.loads(stream.readline()) == {"op":"status"}
print('{"ok":true,"result":{"latencyMs":0,"busy":true}}', end='')
time.sleep(0.05)
print()
assert json.loads(stream.readline()) == {"op":"status"}
print('{"ok":false,"error":"rejected"}')
assert json.loads(stream.readline()) == {"op":"status"}
print('{"ok":true,"result":{}}', end='')
"#;
    let python = if cfg!(windows) { "python" } else { "python3" };
    let mut cmd = Command::from(crate::install::background_command(python));
    let mut child = cmd
        .args(["-I", "-B", "-u", "-c", peer])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    // Exercise the common editor stream, independent of its SSH framing.
    let conn = Connection {
        project: None,
        mux: None,
        id: "peer".into(),
        input: Box::new(child.stdin.take().unwrap()),
        output: BufReader::new(Box::new(child.stdout.take().unwrap())),
        child,
        diagnostics: tokio::spawn(async { String::new() }),
    };
    let ws = Workspace::default();
    ws.0.lock()
        .await
        .insert(conn.id.clone(), Arc::new(Mutex::new(Some(conn))));
    let params = || json!({"connectionId":"peer","path":"ignored"});
    let measured = ws.request("status", &mut params()).await?;
    assert!(measured["latencyMs"].as_u64().unwrap() >= 40);
    assert_eq!(measured, json!({"latencyMs":measured["latencyMs"]}));
    for expected in ["rejected", "response missing", "expired workspace"] {
        let err = ws.request("status", &mut params()).await.unwrap_err();
        assert!(err.to_string().contains(expected), "{err}");
    }
    Ok(())
}

// Exercise relay.cjs's wire protocol against a simulated SSH stdio pipe.
// No OpenSSH, DSH, credentials or remote host are involved.
mod relay {
    use super::*;
    use std::{fs, path::Path};
    use tokio::{io::DuplexStream, net::TcpStream};

    #[derive(serde::Deserialize)]
    struct Route {
        port: u16,
        ticket: String,
    }

    async fn open(dir: &Path) -> Result<(mux::Mux, DuplexStream, DuplexStream, Route)> {
        let (transport, mut peer) = tokio::io::duplex(128 * 1024);
        let (rx, tx) = tokio::io::split(transport);
        let (mut mux, editor) = mux::Mux::start(tx, rx);
        let mut script = vec![0; mux::SCRIPT.len()];
        peer.read_exact(&mut script).await?;
        assert_eq!(script, mux::SCRIPT);
        assert_eq!(read_open(&mut peer, AGENT).await?, 0);
        project::publish(
            &project::Registry::default(),
            &dir.join("mux.conf"),
            "mtest",
            &mut mux,
            "hostname fixture",
        )
        .await?;
        let path = dir.join("mtest.json");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path)?.permissions().mode() & 0o077, 0);
        }
        let route = serde_json::from_slice(&fs::read(path)?)?;
        Ok((mux, editor, peer, route))
    }

    async fn read_open(peer: &mut DuplexStream, expected: &[u8]) -> Result<u32> {
        let id = peer.read_u32().await?;
        assert_eq!(peer.read_u8().await?, 1);
        assert_eq!(peer.read_u32().await? as usize, expected.len());
        let mut data = vec![0; expected.len()];
        peer.read_exact(&mut data).await?;
        assert_eq!(data, expected);
        Ok(id)
    }

    async fn connect(route: &Route, command: &[u8]) -> Result<TcpStream> {
        let mut relay = TcpStream::connect(("127.0.0.1", route.port)).await?;
        relay.write_all(route.ticket.as_bytes()).await?;
        relay.write_u32(command.len() as u32).await?;
        relay.write_all(command).await?;
        Ok(relay)
    }

    #[tokio::test]
    async fn repeated_daemon_starts_share_one_connection_until_close() -> Result<()> {
        timeout(Duration::from_secs(5), async {
            let dir = tempfile::tempdir()?;
            let (mux, _editor, mut peer, route) = open(dir.path()).await?;
            let path = dir.path().join("mtest.json");
            let mut previous = 0;
            for command in ["probe", "daemon", "restart", "exec"] {
                let current: Route = serde_json::from_slice(&fs::read(&path)?)?;
                let mut relay = connect(&current, command.as_bytes()).await?;
                let id = read_open(&mut peer, command.as_bytes()).await?;
                assert!(id > previous);
                previous = id;
                peer.write_u32(id).await?;
                peer.write_all(&[6, 0, 0, 0, 4, 0, 0, 0, 0]).await?;
                let mut reply = Vec::new();
                relay.read_to_end(&mut reply).await?;
                assert_eq!(reply, [6, 0, 0, 0, 4, 0, 0, 0, 0]);
            }
            let mut running = connect(&route, b"running").await?;
            read_open(&mut peer, b"running").await?;
            drop(mux);
            assert!(!path.exists());
            assert_eq!(running.read(&mut [0]).await?, 0);
            Ok(())
        })
        .await?
    }

    #[tokio::test]
    async fn reconnect_rotates_ticket_and_transport_loss_revokes_route() -> Result<()> {
        timeout(Duration::from_secs(5), async {
            let dir = tempfile::tempdir()?;
            let (old, _editor, _peer, first) = open(dir.path()).await?;
            let (new, mut editor, peer, second) = open(dir.path()).await?;
            assert!(!new.closed());
            drop(old);
            let path = dir.path().join("mtest.json");
            let current: Route = serde_json::from_slice(&fs::read(&path)?)?;
            assert_eq!(current.ticket, second.ticket);
            assert_ne!(current.ticket, first.ticket);
            let mut stale = TcpStream::connect(("127.0.0.1", current.port)).await?;
            stale.write_all(first.ticket.as_bytes()).await?;
            assert_eq!(stale.read(&mut [0]).await?, 0);
            drop(peer);
            assert_eq!(editor.read(&mut [0]).await?, 0);
            assert!(new.closed());
            assert!(!path.exists());
            Ok(())
        })
        .await?
    }
}

// Point only at a disposable loopback fixture with a pinned key and an empty /workspace Git tree.
#[tokio::test]
#[ignore = "requires DSH_SSH_FIXTURE_CONFIG for a disposable local SSH server"]
async fn loopback() -> Result<()> {
    let config = std::env::var("DSH_SSH_FIXTURE_CONFIG")?;
    let mut host = fixture();
    if let Ok(port) = std::env::var("DSH_SSH_FIXTURE_PORT") {
        host.port = port.parse()?;
    }
    let ws = Workspace::default();
    let cmd = ssh_command(&host, Some(std::path::Path::new(&config)), false)?;
    let info = ws
        .open(
            &host,
            Connection::start(cmd, "/workspace").await?,
            None,
            None,
        )
        .await?;
    assert_eq!(info["root"], "/workspace");
    let mut wrong = json!({"connectionId":"stale","path":""});
    assert!(ws.request("close", &mut wrong).await.is_err());
    macro_rules! call {
        ($op:literal, $args:tt) => {{
            let mut args = json!($args);
            args["connectionId"] = info["id"].clone();
            ws.request($op, &mut args).await
        }};
    }
    assert!(call!("status", {})?["latencyMs"].is_u64());
    let path = format!("editor {}.py", uuid::Uuid::new_v4());
    let text = "print('远程工作区')\n";
    let v = call!("write",{"path":path,"text":text,"version":null})?;
    assert_eq!(call!("read",{"path":path})?["text"], text);
    let edited = call!("write",{"path":path,"text":"print(1234)\n","version":v["version"]})?;
    assert!(
        call!("write",{"path":path,"text":"stale","version":v["version"]})
            .unwrap_err()
            .to_string()
            .starts_with("conflict:")
    );
    assert!(
        call!("list",{"path":""})?["entries"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["name"] == path)
    );
    assert!(
        call!("git", {})?["changes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["path"] == path)
    );
    assert!(
        call!("diff",{"path":path})?["text"]
            .as_str()
            .unwrap()
            .contains("+print(1234)")
    );
    assert!(
        call!("search",{"query":"print(1234)"})?["matches"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["path"] == path)
    );
    let terminal = call!("termOpen",{"cols":80,"rows":20})?;
    let id = &terminal["id"];
    call!("termResize",{"id":id,"cols":110,"rows":28})?;
    call!("termWrite",{"id":id,"data":format!("python3 '{path}' && pwd && stty size; exit 7\r")})?;
    let mut transcript = String::new();
    let mut status = Value::Null;
    for _ in 0..80 {
        let part = call!("termRead",{"id":id})?;
        transcript.push_str(part["data"].as_str().unwrap());
        if part["running"] == false {
            status = part["exitCode"].clone();
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(status, 7, "{transcript}");
    for expected in ["1234", "/workspace", "28 110"] {
        assert!(transcript.contains(expected), "{transcript}");
    }
    call!("termClose",{"id":id})?;
    call!("delete",{"path":path,"version":edited["version"]})?;
    call!("close", {})?;
    assert!(call!("list",{"path":""}).is_err());
    Ok(())
}

// Disposable loopback only. A harness can run the normal DSH Agent after
// READY appears, then signal completion with a sibling .done file.
#[tokio::test]
#[ignore = "requires isolated DSH and password-only SSH loopback fixtures"]
async fn password_loopback() -> Result<()> {
    use std::{env::var, path::PathBuf};
    let file = PathBuf::from(var("DSH_SSH_FIXTURE_CONFIG")?);
    let node = PathBuf::from(var("DSH_SSH_FIXTURE_NODE")?);
    let root = var("DSH_SSH_FIXTURE_ROOT")?;
    let ready = var("DSH_SSH_FIXTURE_READY")?;
    let mut host = fixture();
    host.port = var("DSH_SSH_FIXTURE_PORT")?.parse()?;
    let home = PathBuf::from(var("DSH_HOME")?);
    let dir = home.join("profiles/fixture/.nsh/ssh-hosts");
    let cfg = dir.join("mux.conf");
    ensure!(cfg.is_file() && root.starts_with('/'), "missing fixture");
    let mut cmd = ssh_command(&host, Some(&file), true)?;
    let password = zeroize::Zeroizing::new(var("DSH_SSH_FIXTURE_PASSWORD")?);
    cmd.env_remove("DSH_SSH_FIXTURE_PASSWORD")
        .env_remove("DSH_HOST_TOKEN");
    let login = password::prepare(&mut cmd, &host, Some(&file), password, &node, &dir).await?;
    let (mut conn, info) = Connection::start(cmd, &root).await?;
    assert_eq!(info["root"], root);
    let destination = login.destination.clone();
    drop(login);
    let alias = format!(
        "m{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let handle = format!("nsh-mux-{alias}");
    project::publish(
        &project::Registry::default(),
        &cfg,
        &alias,
        conn.mux.as_mut().unwrap(),
        &destination,
    )
    .await?;
    let url = var("DSH_HOST_URL")?;
    ensure!(url.starts_with("http://127.0.0.1:"), "loopback only");
    let dsh =
        crate::connection::DshConnection::connect(&url, &var("DSH_HOST_TOKEN")?, true).await?;
    let mut attempts = 0;
    loop {
        let listing = dsh
            .rpc_call(
                "execHostOption/listDirectories",
                json!({"handle":handle,"path":root}),
            )
            .await;
        match listing {
            Err(e) if attempts < 12 && e.to_string().contains("unknown-host") => {
                attempts += 1;
                tokio::time::sleep(Duration::from_millis(140)).await;
            }
            result => {
                let listing = result?;
                assert_eq!(listing["path"], root);
                assert_eq!(listing["home"], info["home"]);
                break;
            }
        }
    }
    let route = dir.join(format!("{alias}.json"));
    assert!(route.is_file());
    std::fs::write(
        &ready,
        serde_json::to_vec(&json!({"handle":handle,"root":root}))?,
    )?;
    let done = PathBuf::from(format!("{ready}.done"));
    timeout(Duration::from_secs(145), async {
        while !done.is_file() {
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
    })
    .await?;
    let data = unpack(
        conn.exchange(&json!({"op":"read","path":"fixture.txt"}))
            .await?,
    )?;
    ensure!(
        data["text"]
            .as_str()
            .is_some_and(|s| s.contains("remote updated only")),
        "agent edits not visible to editor"
    );
    drop(conn);
    assert!(!route.exists());
    Ok(())
}

// Use the real bundled scripts and local pipes, without credentials or sshd.
// Windows runs this explicitly on a developer machine with WSL Ubuntu installed.
#[tokio::test]
#[cfg_attr(windows, ignore = "requires WSL Ubuntu")]
async fn ssh_binary_transfer_through_mux() -> Result<()> {
    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::from(crate::install::background_command("wsl.exe"));
        c.args(["-d", "Ubuntu", "--exec", "python3"]);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = Command::new("python3");
    let loader = format!(
        r#"import os, sys, tempfile, threading
from http.server import HTTPServer, BaseHTTPRequestHandler
temp = tempfile.TemporaryDirectory()
os.environ['HOME'] = temp.name
class Echo(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(self.path.encode())
    def log_message(self, *args):
        pass
server = HTTPServer(('127.0.0.1', 0), Echo)
with open(os.path.join(temp.name, 'port.txt'), 'w') as f:
    f.write(str(server.server_port))
threading.Thread(target=server.handle_request, daemon=True).start()
exec(compile(sys.stdin.buffer.read({}), '<fixture>', 'exec'))"#,
        mux::SCRIPT.len()
    );
    cmd.args(["-I", "-B", "-u", "-c", &loader]);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let (mut conn, _) = Connection::start(cmd, "~").await?;
    let reply = unpack(
        conn.exchange(&json!({"op":"read","path":"port.txt"}))
            .await?,
    )?;
    let port = reply["text"].as_str().unwrap().parse::<u16>()?;
    let mux = conn.mux.as_mut().unwrap();
    let preview = mux.preview(port, 4).await?;
    let local = preview["localPort"].as_u64().unwrap() as u16;
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", local)).await?;
    stream
        .write_all(b"GET /project/test?preview=1 HTTP/1.0\r\n\r\n")
        .await?;
    let mut response = String::new();
    timeout(
        Duration::from_secs(10),
        stream.read_to_string(&mut response),
    )
    .await??;
    assert!(response.starts_with("HTTP/1.0 200"));
    assert!(response.ends_with("/project/test?preview=1"));
    mux.stop_preview(preview["id"].as_str().unwrap());
    let id = conn.id.clone();
    let workspace = Workspace::default();
    workspace
        .0
        .lock()
        .await
        .insert(id.clone(), Arc::new(Mutex::new(Some(conn))));
    let status = workspace
        .request("status", &mut json!({"connectionId":id}))
        .await?;
    assert!(status["latencyMs"].is_u64());
    let dir = tempfile::tempdir()?;
    let source = dir.path().join("sample.bin");
    let copy = dir.path().join("copy.bin");
    let data: Vec<u8> = (0..1_240_000).map(|i| (i % 251) as u8).collect();
    std::fs::write(&source, &data)?;
    let upload = json!({"connectionId":id,"path":"文件 01.bin","local":source});
    let download = json!({"connectionId":id,"path":"文件 01.bin","local":copy});
    assert_eq!(
        workspace.transfer("upload", &upload).await?["bytes"],
        data.len()
    );
    assert!(workspace.transfer("upload", &upload).await.is_err());
    assert_eq!(
        workspace.transfer("download", &download).await?["bytes"],
        data.len()
    );
    assert_eq!(std::fs::read(&copy)?, data);
    std::fs::write(&copy, b"keep")?;
    assert!(workspace.transfer("download", &download).await.is_err());
    assert_eq!(std::fs::read(&copy)?, b"keep");
    workspace
        .request("close", &mut json!({"connectionId":id}))
        .await?;
    Ok(())
}

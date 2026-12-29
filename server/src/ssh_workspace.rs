//! The native backend owns an isolated OpenSSH process. Source, paths, file
//! contents and terminal input travel over stdin, never as shell arguments.
use crate::{service::DshNshService, types::RemoteHost};
use anyhow::{Context, Result, anyhow, bail, ensure};
use serde_json::{Value, json};
use std::{collections::HashMap, process::Stdio, sync::Arc, time::Duration};
mod host_key;
mod mux;
mod password;
pub(crate) mod project;
mod ssh_config;
mod transfer;
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::Mutex,
    task::JoinHandle,
    time::{Instant, timeout},
};
const AGENT: &[u8] = include_bytes!("ssh_workspace/agent.py");
const MAX_FRAME: usize = 8 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(25);
// Allow an established transport to recover after brief Wi-Fi interruptions.
// Don't let a foreground read expire before OpenSSH's own keepalive window.
const ALIVE_INTERVAL: u64 = 10;
const ALIVE_MISSES: u64 = 6;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(ALIVE_INTERVAL * (ALIVE_MISSES + 1));

#[derive(Default)]
pub struct Workspace(Mutex<HashMap<String, Arc<Mutex<Option<Connection>>>>>);

struct Connection {
    project: Option<Arc<project::Project>>,
    mux: Option<mux::Mux>,
    id: String,
    child: Child,
    input: Box<dyn AsyncWrite + Send + Unpin>,
    output: BufReader<Box<dyn AsyncRead + Send + Unpin>>,
    diagnostics: JoinHandle<String>,
}

impl Drop for Connection {
    fn drop(&mut self) {
        self.diagnostics.abort();
        // kill_on_drop covers native reload, lost replies and timeout.
    }
}

fn endpoint(host: &RemoteHost) -> String {
    json!([
        host.username.as_deref().unwrap_or(""),
        host.address,
        host.port
    ])
    .to_string()
}

fn validate_host(host: &RemoteHost) -> Result<()> {
    let user = host.username.as_deref().unwrap_or("");
    let valid = |item: &str| {
        !item.starts_with('-')
            && item.len() <= 255
            && item
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-'))
    };
    ensure!(
        host.kind == "ssh"
            && host.port > 0
            && valid(user)
            && !host.address.is_empty()
            && (valid(&host.address) || host.address.parse::<std::net::Ipv6Addr>().is_ok()),
        "ssh/invalid-host: check the SSH alias, username and port"
    );
    Ok(())
}

enum Auth {
    Key,
    Password,
    VerifyHost,
}

fn ssh_base(host: &RemoteHost, config: Option<&std::path::Path>, auth: Auth) -> Result<Command> {
    validate_host(host)?;
    let user = host.username.as_deref().unwrap_or("");
    let mut cmd = Command::from(crate::install::background_command("ssh"));
    if let Some(config) = config {
        cmd.arg("-F").arg(config);
    }
    cmd.args([
        "-T",
        "-o",
        if matches!(auth, Auth::Key) {
            "BatchMode=yes"
        } else {
            "BatchMode=no"
        },
        "-o",
        if matches!(auth, Auth::VerifyHost) {
            "StrictHostKeyChecking=ask"
        } else {
            "StrictHostKeyChecking=yes"
        },
        "-o",
        "ConnectTimeout=10",
        "-o",
        &format!("ServerAliveInterval={ALIVE_INTERVAL}"),
        "-o",
        &format!("ServerAliveCountMax={ALIVE_MISSES}"),
        "-o",
        "ClearAllForwardings=yes",
        "-o",
        "ForwardAgent=no",
        "-o",
        "ForwardX11=no",
        "-o",
        "PermitLocalCommand=no",
        "-o",
        "ControlMaster=no",
        "-o",
        "ControlPath=none",
        "-o",
        "RemoteCommand=none",
    ]);
    if matches!(auth, Auth::VerifyHost) {
        cmd.args([
            "-nN",
            "-o",
            "FingerprintHash=sha256",
            "-o",
            "PreferredAuthentications=none",
            "-o",
            "IdentityAgent=none",
            "-o",
            "UpdateHostKeys=no",
        ]);
    } else if matches!(auth, Auth::Password) {
        cmd.args([
            "-o",
            "PreferredAuthentications=password",
            "-o",
            "PasswordAuthentication=yes",
            "-o",
            "NumberOfPasswordPrompts=1",
            "-o",
            "PubkeyAuthentication=no",
            "-o",
            "KbdInteractiveAuthentication=no",
            "-o",
            "IdentityAgent=none",
        ]);
    }
    if !user.is_empty() {
        cmd.arg("-l").arg(user);
    }
    if !host.id.starts_with("config:") {
        cmd.arg("-p").arg(host.port.to_string());
    }
    Ok(cmd)
}

fn ssh_command(
    host: &RemoteHost,
    config: Option<&std::path::Path>,
    password: bool,
) -> Result<Command> {
    let mut cmd = ssh_base(
        host,
        config,
        if password { Auth::Password } else { Auth::Key },
    )?;
    cmd.arg("--").arg(&host.address);
    // Minimal EL8 hosts ship Python as platform-python without a python3
    // executable. Select it before consuming any of the SSH input stream.
    // Avoid buffered read-ahead into the first binary frame of the mux.
    cmd.arg(format!(
        concat!(
            "if command -v python3 >/dev/null 2>&1; then py=python3; ",
            "elif test -x /usr/libexec/platform-python; then py=/usr/libexec/platform-python; ",
            r#"else echo "python3 unavailable" >&2; exit 127; fi; exec "$py" -I -B -u -c '"#,
            r#"import io,sys;sys.version_info >= (3,6) or sys.exit("python3 >= 3.6 required");"#,
            r#"exec(compile(io.BufferedReader(io.FileIO(0,closefd=False),1).read({}),"<dsh-ssh>","exec"))'"#,
        ),
        mux::SCRIPT.len()
    ));
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    Ok(cmd)
}

impl Connection {
    async fn start(mut cmd: Command, path: &str) -> Result<(Self, Value)> {
        let mut child = cmd
            .spawn()
            .context("ssh/unavailable: cannot start OpenSSH")?;
        let input = child.stdin.take().context("ssh/stdin")?;
        let output = child.stdout.take().context("ssh/stdout")?;
        let mut err = child.stderr.take().context("ssh/stderr")?;
        let diagnostics = tokio::spawn(async move {
            let mut data = Vec::new();
            let mut buf = [0; 2048];
            while let Ok(n) = err.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                data.extend_from_slice(&buf[..n]);
                if data.len() > 4096 {
                    data.drain(..data.len() - 4096);
                }
            }
            String::from_utf8_lossy(&data)
                .lines()
                .rev()
                .take(3)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .filter(|c| !c.is_control())
                .take(512)
                .collect()
        });
        // Key and password workspaces share the same editor and preview transport.
        // Only password workspaces publish the authenticated DSH exec relay.
        let (mux, stream) = mux::Mux::start(input, output);
        let (rx, tx) = tokio::io::split(stream);
        let mut conn = Self {
            project: None,
            mux: Some(mux),
            id: uuid::Uuid::new_v4().to_string(),
            child,
            input: Box::new(tx),
            output: BufReader::new(Box::new(rx)),
            diagnostics,
        };
        let result = timeout(TIMEOUT, conn.exchange(&json!({"op":"open", "path":path})))
            .await
            .map_err(|_| anyhow!("ssh/timeout: opening workspace"))?;
        let info = match result {
            Ok(reply) => unpack(reply)?,
            Err(_) => {
                let detail = timeout(Duration::from_millis(600), &mut conn.diagnostics)
                    .await
                    .ok()
                    .and_then(Result::ok)
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "no valid response from remote Python 3".to_owned());
                if detail.contains("has changed and you have requested strict checking") {
                    bail!("ssh/host-key-changed");
                }
                if detail.contains(" host key is known for ")
                    && detail.contains("requested strict checking")
                {
                    bail!(host_key::UNAVAILABLE);
                }
                bail!("ssh/disconnected: {detail}");
            }
        };
        for key in ["root", "home", "user", "hostname"] {
            ensure!(
                info[key].is_string(),
                "ssh/disconnected: invalid workspace response"
            );
        }
        Ok((conn, info))
    }

    async fn exchange(&mut self, request: &Value) -> Result<Value> {
        let mut bytes = serde_json::to_vec(request)?;
        ensure!(bytes.len() < MAX_FRAME, "request too large");
        bytes.push(b'\n');
        self.input.write_all(&bytes).await?;
        self.input.flush().await?;
        bytes.clear();
        let count = (&mut self.output)
            .take(MAX_FRAME as u64)
            .read_until(b'\n', &mut bytes)
            .await?;
        ensure!(
            count > 0 && bytes.last() == Some(&b'\n'),
            "response missing or too large"
        );
        let reply: Value = serde_json::from_slice(&bytes)?;
        ensure!(
            matches!(reply["ok"].as_bool(),Some(true) if reply["result"].is_object())
                || matches!(reply["ok"].as_bool(),Some(false) if reply["error"].is_string()),
            "invalid response"
        );
        Ok(reply)
    }
}

fn unpack(mut reply: Value) -> Result<Value> {
    if reply["ok"] != true {
        bail!(
            "{}",
            reply["error"].as_str().unwrap_or("ssh/request-failed")
        );
    }
    Ok(reply["result"].take())
}

impl Workspace {
    pub async fn dispatch(
        &self,
        service: &DshNshService,
        op: &str,
        mut params: Value,
    ) -> Result<Value> {
        if op == "aliases" {
            return ssh_config::aliases();
        }
        if op == "open" {
            let password = password::take(&mut params)?;
            let id = params["hostId"].as_str().context("ssh/host-not-found")?;
            let host = if let Some(alias) = id.strip_prefix("config:") {
                ensure!(
                    ssh_config::aliases()?
                        .as_array()
                        .is_some_and(|rows| rows.iter().any(|row| row["alias"] == alias)),
                    "ssh/host-not-found"
                );
                RemoteHost {
                    id: id.into(),
                    name: alias.into(),
                    address: alias.into(),
                    kind: "ssh".into(),
                    port: 22,
                    username: None,
                    fingerprint: None,
                    relay_url: None,
                    has_dsh: false,
                    connected: false,
                    latency_ms: None,
                }
            } else {
                service.remote_host(id).context("ssh/host-not-found")?
            };
            ensure!(
                params["endpoint"] == endpoint(&host),
                "ssh/host-changed: reselect the host"
            );
            let target = project::target(service, &host)?;
            let path = params["path"].as_str().context("ssh/invalid-path")?;
            ensure!(
                path.len() <= 4096
                    && !path.chars().any(char::is_control)
                    && (path == "~" || path.starts_with("~/") || path.starts_with('/')),
                "ssh/invalid-path"
            );
            let verify = async |expected: Option<&str>| {
                host_key::verify(
                    &target.host,
                    target.file.as_deref(),
                    &crate::tools::node(&service.dsh_home),
                    expected,
                )
                .await
            };
            let trusted = params.get("trustedFingerprint");
            if let Some(value) = trusted {
                verify(Some(value.as_str().context("ssh/invalid-fingerprint")?)).await?;
            }
            let mut cmd = ssh_command(&target.host, target.file.as_deref(), password.is_some())?;
            let login = if let Some(secret) = password {
                let file = crate::inject::registry::ssh_hosts_file(
                    &service.dsh_home,
                    service.runtime.profile(),
                )?;
                Some(
                    password::prepare(
                        &mut cmd,
                        &target.host,
                        target.file.as_deref(),
                        secret,
                        &crate::tools::node(&service.dsh_home),
                        file.parent().context("ssh/invalid-path")?,
                    )
                    .await?,
                )
            } else {
                None
            };
            let result = Connection::start(cmd, path).await;
            if trusted.is_none()
                && matches!(&result, Err(e) if e.downcast_ref::<&str>() == Some(&host_key::UNAVAILABLE))
            {
                drop(login);
                bail!("ssh/unknown-host: {}", verify(None).await?);
            }
            let binding = (params["browseOnly"] != true).then_some((service, target));
            return self.open(&host, result?, binding, login).await;
        }
        match op {
            "upload" | "download" => self.transfer(op, &params).await,
            "transfer" => bail!("ssh/unknown-action"),
            _ => self.request(op, &mut params).await,
        }
    }

    async fn open(
        &self,
        host: &RemoteHost,
        (mut conn, mut info): (Connection, Value),
        binding: Option<(&DshNshService, project::Target)>,
        login: Option<password::Login>,
    ) -> Result<Value> {
        let destination = login.as_ref().map(|l| l.destination.clone());
        drop(login);
        if let Some((service, target)) = binding {
            conn.project = Some(
                project::register(
                    service,
                    host,
                    target,
                    &mut info,
                    conn.mux.as_mut().zip(destination.as_deref()),
                )
                .await?,
            );
        }
        info["id"] = json!(conn.id);
        info["hostId"] = json!(host.id);
        info["hostName"] = json!(host.name);
        info["endpoint"] = json!(endpoint(host));
        let mut slots = self.0.lock().await;
        slots.retain(|_, s| s.try_lock().map_or(true, |c| c.is_some()));
        slots.insert(conn.id.clone(), Arc::new(Mutex::new(Some(conn))));
        Ok(info)
    }

    async fn request(&self, op: &str, params: &mut Value) -> Result<Value> {
        ensure!(
            matches!(
                op,
                "list"
                    | "status"
                    | "read"
                    | "write"
                    | "mkdir"
                    | "rename"
                    | "delete"
                    | "search"
                    | "findFiles"
                    | "git"
                    | "diff"
                    | "gitStage"
                    | "gitDiscard"
                    | "gitCommit"
                    | "gitPush"
                    | "transfer"
                    | "forward"
                    | "unforward"
                    | "termOpen"
                    | "termRead"
                    | "termWrite"
                    | "termResize"
                    | "termClose"
                    | "close"
            ),
            "ssh/unknown-action"
        );
        let id = params["connectionId"]
            .as_str()
            .context("ssh/missing-id")?
            .to_owned();
        let status = op == "status";
        let fields = params.as_object_mut().context("ssh/invalid-request")?;
        if status {
            fields.clear();
        } else {
            fields.remove("connectionId");
        }
        params["op"] = json!(op);
        // A cancelled exchange may have left an unread reply. Put the channel
        // back only after a complete frame, including remote operation errors.
        let channel = self
            .0
            .lock()
            .await
            .get(&id)
            .cloned()
            .context("ssh/disconnected: expired workspace")?;
        let mut slot = if status {
            // Never queue background probes behind file or terminal requests.
            let Ok(slot) = channel.try_lock() else {
                return Ok(json!({"busy":true}));
            };
            slot
        } else {
            channel.lock().await
        };
        let mut conn = slot.take().context("ssh/disconnected: expired workspace")?;
        if matches!(op, "forward" | "unforward") {
            let active = slot.insert(conn);
            ensure!(active.project.is_some(), "ssh/invalid-workspace");
            let mux = active.mux.as_mut().context("ssh/disconnected")?;
            if op == "unforward" {
                mux.stop_preview(params["id"].as_str().context("ssh/invalid-preview")?);
                return Ok(json!({}));
            }
            let port = params["port"]
                .as_u64()
                .and_then(|p| u16::try_from(p).ok())
                .filter(|p| *p != 0)
                .context("ssh/invalid-port")?;
            let family = match params["family"].as_u64() {
                Some(4) => 4,
                Some(6) => 6,
                _ => 0,
            };
            return mux.preview(port, family).await;
        }
        if status {
            ensure!(
                matches!(conn.child.try_wait(), Ok(None))
                    && !conn.mux.as_ref().is_some_and(mux::Mux::closed),
                "ssh/disconnected: SSH transport closed"
            );
        }
        if op == "close" {
            conn.project = None;
            self.0.lock().await.remove(&id);
            let _ = timeout(Duration::from_secs(2), async {
                let _ = conn.exchange(params).await;
                conn.mux = None;
                let _ = conn.child.wait().await;
            })
            .await;
            return Ok(json!({}));
        }
        let started = status.then(Instant::now);
        let reply = timeout(REQUEST_TIMEOUT, conn.exchange(params))
            .await
            .map_err(|_| anyhow!("ssh/timeout: check the remote state before retrying"))?
            .map_err(|e| anyhow!("ssh/disconnected: {e}"))?;
        *slot = Some(conn);
        let result = unpack(reply)?;
        if let Some(started) = started {
            return Ok(json!({"latencyMs":started.elapsed().as_millis()}));
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests;

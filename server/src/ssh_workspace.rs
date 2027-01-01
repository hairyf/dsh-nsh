//! Native OpenSSH/SFTP workspaces and DSH execution hosts for local containers.
use crate::{
    connection::DshConnection,
    inject::registry::local_workspaces,
    pty::{PtyBackend, PtyBuffer},
    service::DshNshService,
    types::RemoteHost,
};
use anyhow::{Context, Result, anyhow, bail, ensure};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex as StdMutex},
    time::Duration,
};
use tokio::{
    process::Command,
    sync::Mutex,
    time::{Instant, timeout},
};

mod git;
mod listeners;
mod password;
pub(crate) mod project;
mod reconnect;
mod sftp;
mod ssh_config;
mod tmux;
mod transfer;

const OPS_API: &str = "/api/nsh-exec-host/call";
const ALIVE_INTERVAL: u64 = 10;
const ALIVE_MISSES: u64 = 6;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(ALIVE_INTERVAL * (ALIVE_MISSES + 1));

#[derive(Default)]
pub struct Workspace {
    connections: Mutex<HashMap<String, Arc<Mutex<Option<Connection>>>>>,
    pending: StdMutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>,
}

struct RemoteTerminal {
    pty: PtyBackend,
    buffer: Arc<StdMutex<PtyBuffer>>,
    offset: u64,
}

impl Drop for RemoteTerminal {
    fn drop(&mut self) {
        self.pty.kill();
    }
}

struct Connection {
    transfer: transfer::Manager,
    sftp: Option<Arc<sftp::Channel>>,
    handle: String,
    root: String,
    host: RemoteHost,
    config_file: Option<PathBuf>,
    password: Option<password::Broker>,
    _project: Option<Arc<project::Project>>,
    recovery: Option<reconnect::Target>,
    tmux_socket: Option<String>,
    terminals: HashMap<String, RemoteTerminal>,
}

fn command(
    host: &RemoteHost,
    config: Option<&Path>,
    password: Option<&password::Broker>,
    subsystem: bool,
) -> Result<Command> {
    let mut cmd = ssh_base(host, config, password.is_some())?;
    if let Some(broker) = password {
        cmd.envs(broker.askpass_envs());
    }
    if subsystem {
        cmd.arg("-s");
    }
    cmd.arg("--").arg(&host.address);
    Ok(cmd)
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

pub(super) fn ssh_base(
    host: &RemoteHost,
    config: Option<&Path>,
    password: bool,
) -> Result<Command> {
    validate_host(host)?;
    let mut cmd = Command::from(crate::install::background_command("ssh"));
    cmd.args(ssh_args(host, config, password, false));
    Ok(cmd)
}

fn ssh_args(host: &RemoteHost, config: Option<&Path>, password: bool, tty: bool) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(config) = config {
        args.push("-F".into());
        args.push(config.to_string_lossy().into_owned());
    }
    args.push(if tty { "-tt" } else { "-T" }.into());
    for opt in [
        if password {
            "BatchMode=no"
        } else {
            "BatchMode=yes"
        },
        "StrictHostKeyChecking=yes",
        "ConnectTimeout=10",
        &format!("ServerAliveInterval={ALIVE_INTERVAL}"),
        &format!("ServerAliveCountMax={ALIVE_MISSES}"),
        "ClearAllForwardings=yes",
        "ForwardAgent=no",
        "ForwardX11=no",
        "PermitLocalCommand=no",
        "ControlMaster=no",
        "ControlPath=none",
        "RemoteCommand=none",
    ] {
        args.push("-o".into());
        args.push(opt.into());
    }
    if password {
        for opt in [
            "PreferredAuthentications=password",
            "PasswordAuthentication=yes",
            "NumberOfPasswordPrompts=1",
            "PubkeyAuthentication=no",
            "KbdInteractiveAuthentication=no",
            "IdentityAgent=none",
        ] {
            args.push("-o".into());
            args.push(opt.into());
        }
    }
    if let Some(user) = host.username.as_deref().filter(|s| !s.is_empty()) {
        args.push("-l".into());
        args.push(user.into());
    }
    if !host.id.starts_with("config:") {
        args.push("-p".into());
        args.push(host.port.to_string());
    }
    args
}

fn shell_quote(path: &str) -> String {
    format!("'{}'", path.replace('\'', "'\\''"))
}

async fn call_ops(
    conn: &DshConnection,
    handle: &str,
    root: &str,
    op: &str,
    params: Value,
) -> Result<Value> {
    let reply = timeout(
        REQUEST_TIMEOUT,
        conn.http_request(
            "POST",
            OPS_API,
            Some(json!({ "handle": handle, "root": root, "op": op, "params": params })),
        ),
    )
    .await
    .context("ssh/timeout: remote host did not reply in time")??;
    if reply["ok"] == true {
        Ok(reply["value"].clone())
    } else {
        let msg = reply["error"].as_str().unwrap_or("ssh/failed");
        bail!("{msg}");
    }
}

async fn call_ops_retry_host(
    conn: &DshConnection,
    handle: &str,
    root: &str,
    op: &str,
    params: Value,
) -> Result<Value> {
    let mut retries = 10;
    loop {
        match call_ops(conn, handle, root, op, params.clone()).await {
            Err(err) if retries > 0 && err.to_string().contains("unknown-host") => {
                retries -= 1;
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
            other => return other,
        }
    }
}

impl Workspace {
    pub async fn dispatch(
        &self,
        service: &DshNshService,
        op: &str,
        mut params: Value,
    ) -> Result<Value> {
        if op == "aliases" {
            return Ok(ssh_config::aliases()?);
        }
        if op == "localTargets" {
            let kind = params["kind"].as_str().context("workspace/invalid-kind")?;
            return local_workspaces::targets(service, kind, None).await;
        }
        if op == "open" {
            let Some(request) = params["requestId"].as_str().map(str::to_owned) else {
                return self.open(service, &mut params).await;
            };
            let (cancel, cancelled) = tokio::sync::oneshot::channel();
            {
                let mut pending = self.pending.lock().unwrap();
                ensure!(!pending.contains_key(&request), "ssh/duplicate-request");
                pending.insert(request.clone(), cancel);
            }
            let result = tokio::select! {
                biased;
                _ = cancelled => Err(anyhow!("ssh/cancelled")),
                opened = self.open(service, &mut params) => opened,
            };
            self.pending.lock().unwrap().remove(&request);
            return result;
        }
        if op == "cancelOpen" {
            let id = params["requestId"]
                .as_str()
                .context("ssh/invalid-request")?;
            if let Some(cancel) = self.pending.lock().unwrap().remove(id) {
                let _ = cancel.send(());
            }
            return Ok(json!({}));
        }
        if op == "close" {
            let id = params["connectionId"]
                .as_str()
                .context("ssh/invalid-request")?;
            let removed = self.connections.lock().await.remove(id);
            if let Some(cell) = removed {
                cell.lock().await.take();
            }
            return Ok(json!({}));
        }
        let id = params["connectionId"]
            .as_str()
            .context("ssh/invalid-request")?
            .to_owned();
        if let Some(obj) = params.as_object_mut() {
            obj.remove("connectionId");
        }
        let cell = self
            .connections
            .lock()
            .await
            .get(&id)
            .cloned()
            .context("ssh/disconnected: expired workspace connection")?;
        if op == "recover" {
            return reconnect::recover(service, &cell).await;
        }
        if op == "status" {
            let Ok(guard) = cell.try_lock() else {
                return Ok(json!({ "busy": true }));
            };
            if let Some(channel) = guard.as_ref().and_then(|c| c.sftp.clone()) {
                drop(guard);
                let started = Instant::now();
                channel
                    .session
                    .metadata(channel.root.as_str())
                    .await
                    .map_err(sftp::failure)?;
                return Ok(json!({"latencyMs":started.elapsed().as_millis()}));
            }
            let handle = guard
                .as_ref()
                .context("ssh/disconnected: expired workspace connection")?
                .handle
                .clone();
            let root = guard.as_ref().unwrap().root.clone();
            drop(guard);
            let dsh = service.host_connection().await?;
            let started = Instant::now();
            call_ops(&dsh, &handle, &root, "status", json!({})).await?;
            let ms = started.elapsed().as_millis().min(u64::MAX as u128) as u64;
            return Ok(json!({ "latencyMs": ms }));
        }
        if matches!(
            op,
            "termList" | "termOpen" | "termRead" | "termWrite" | "termResize" | "termClose"
        ) {
            return self.terminal_op(service, &cell, op, &params).await;
        }
        let (handle, root) = {
            let guard = cell.lock().await;
            let c = guard
                .as_ref()
                .context("ssh/disconnected: expired workspace connection")?;
            if op == "listeners" {
                ensure!(
                    c._project.is_some() && c.host.kind == "ssh",
                    "ssh/project-required"
                );
                let cmd = command(
                    &c.host,
                    c.config_file.as_deref(),
                    c.password.as_ref(),
                    false,
                )?;
                drop(guard);
                return listeners::detect(cmd).await;
            }
            if let Some(channel) = c.sftp.clone() {
                ensure!(
                    c._project.is_some() || matches!(op, "list" | "mkdir"),
                    "ssh/project-required"
                );
                if op.starts_with("transfer") {
                    return c.transfer.call(channel, op, &params);
                }
                if matches!(op, "git" | "diff") {
                    let cmd = command(
                        &c.host,
                        c.config_file.as_deref(),
                        c.password.as_ref(),
                        false,
                    )?;
                    drop(guard);
                    return git::run(cmd, &channel, op, &params).await;
                }
                drop(guard);
                return channel.call(op, &params).await;
            }
            (c.handle.clone(), c.root.clone())
        };
        let dsh = service.host_connection().await?;
        call_ops(&dsh, &handle, &root, op, params).await
    }

    async fn open(&self, service: &DshNshService, params: &mut Value) -> Result<Value> {
        let password = password::take(params)?;
        let id = params["hostId"].as_str().context("ssh/host-not-found")?;
        let host = if let Some(draft) = params.get("draftHost") {
            ensure!(
                params["browseOnly"] == true && id == "draft" && params["path"] == "~",
                "ssh/invalid-request"
            );
            let host: RemoteHost = serde_json::from_value(draft.clone())?;
            ensure!(
                host.id == id && host.name == host.address,
                "ssh/invalid-host"
            );
            validate_host(&host)?;
            host
        } else if let Some(kind) = local_workspaces::kind(id) {
            ensure!(password.is_none(), "workspace/invalid-auth");
            let value = local_workspaces::targets(service, kind, Some(id)).await?;
            let host: RemoteHost = serde_json::from_value(value)?;
            ensure!(
                host.id == id && host.kind == kind,
                "workspace/invalid-target"
            );
            host
        } else if let Some(alias) = id.strip_prefix("config:") {
            RemoteHost {
                id: id.into(),
                kind: "ssh".into(),
                name: alias.into(),
                address: alias.into(),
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
        let path = params["path"].as_str().unwrap_or("~").to_owned();
        let browse_only = params["browseOnly"] == true;
        let identity = reconnect::identity(&host)?;
        let recovery =
            (!browse_only && host.kind == "ssh").then(|| reconnect::Target::new(identity));
        let target = if local_workspaces::kind(id).is_some() || params.get("draftHost").is_some() {
            project::Target {
                host: host.clone(),
                handle: format!("nsh-{id}"),
                file: None,
            }
        } else {
            project::target(service, &host)?
        };

        let mut broker = if let Some(secret) = password {
            let file = crate::inject::registry::ssh_hosts_file(
                &service.dsh_home,
                service.runtime.profile(),
            )?;
            let dir = file.parent().context("ssh/invalid-path")?;
            Some(
                password::Broker::start(
                    &target.host,
                    target.file.as_deref(),
                    secret,
                    crate::tools::node(&service.dsh_home),
                    dir,
                )
                .await?,
            )
        } else {
            None
        };

        let key = project::digest(
            &json!([service.runtime.profile(), host.id, endpoint(&host), path]).to_string(),
        );
        let alias = format!("m{key}");
        let sftp = if host.kind == "ssh" {
            let mut cmd = command(&target.host, target.file.as_deref(), broker.as_ref(), true)?;
            cmd.arg("sftp");
            Some(Arc::new(sftp::Channel::start(cmd, &path).await?))
        } else {
            None
        };
        let (handle, alternate) = if let Some(b) = broker.as_mut().filter(|_| !browse_only) {
            let mux_handle = project::publish_password_alias(service, &alias, b, &target)?;
            (mux_handle, target.handle.clone())
        } else {
            (target.handle.clone(), format!("nsh-mux-{alias}"))
        };

        let (root, home) = if let Some(channel) = &sftp {
            (channel.root.clone(), channel.home.clone())
        } else {
            let dsh = service.host_connection().await?;
            let info =
                call_ops_retry_host(&dsh, &handle, "", "info", json!({ "path": path })).await?;
            let root = info["root"]
                .as_str()
                .context("ssh/missing-root")?
                .to_owned();
            let home = info["home"].as_str().unwrap_or(&root).to_owned();
            (root, home)
        };

        let (proj, workspace_json) = if browse_only {
            (None, None)
        } else {
            let (p, ws) =
                project::register(service, &host, handle.clone(), alternate, &root, &home).await?;
            (Some(p), Some(ws))
        };

        let conn_id = uuid::Uuid::new_v4().to_string();
        let tmux_socket = workspace_json
            .as_ref()
            .filter(|_| host.kind == "ssh")
            .and_then(|ws| tmux::socket(ws["path"].as_str()?));
        let mut reply = json!({
            "id": conn_id,
            "recoverable": recovery.is_some(),
            "tmux": tmux_socket.is_some(),
            "root": root,
            "home": home,
            "user": host.username.as_deref().unwrap_or(""),
            "hostname": host.address,
            "hostName": host.name,
            "hostId": host.id,
            "endpoint": endpoint(&host),
        });
        if let Some(ws) = workspace_json {
            reply["workspace"] = ws;
        }

        let conn = Connection {
            transfer: transfer::Manager::default(),
            sftp,
            handle,
            root,
            host: target.host,
            config_file: target.file,
            password: broker,
            _project: proj,
            recovery,
            tmux_socket,
            terminals: HashMap::new(),
        };
        self.connections
            .lock()
            .await
            .insert(conn_id, Arc::new(Mutex::new(Some(conn))));
        Ok(reply)
    }

    async fn terminal_op(
        &self,
        service: &DshNshService,
        cell: &Arc<Mutex<Option<Connection>>>,
        op: &str,
        params: &Value,
    ) -> Result<Value> {
        let mut guard = cell.lock().await;
        let conn = guard
            .as_mut()
            .context("ssh/disconnected: expired workspace connection")?;
        if op == "termList" || (op == "termOpen" && params.get("tmux").is_some()) {
            reconnect::check_target(service, conn)?;
        }
        match op {
            "termList" => {
                let socket = conn
                    .tmux_socket
                    .as_deref()
                    .context("ssh/project-required")?;
                let mut cmd = command(
                    &conn.host,
                    conn.config_file.as_deref(),
                    conn.password.as_ref(),
                    false,
                )?;
                cmd.arg(tmux::list_command(socket));
                drop(guard);
                tmux::list(cmd).await
            }
            "termOpen" => {
                let cols = params["cols"].as_u64().unwrap_or(80).clamp(20, 500) as u16;
                let rows = params["rows"].as_u64().unwrap_or(24).clamp(5, 200) as u16;
                let tmux = params
                    .get("tmux")
                    .map(|target| {
                        let socket = conn
                            .tmux_socket
                            .as_deref()
                            .context("ssh/project-required")?;
                        let target = target.as_str().context("tmux/invalid-session")?;
                        tmux::open(socket, &conn.root, target)
                    })
                    .transpose()?;
                let (program, args) = local_workspaces::terminal(&conn.host, &conn.root)
                    .unwrap_or_else(|| {
                        let mut args = ssh_args(
                            &conn.host,
                            conn.config_file.as_deref(),
                            conn.password.is_some(),
                            true,
                        );
                        args.push("--".into());
                        args.push(conn.host.address.clone());
                        args.push(match &tmux {
                            Some((_, command)) => command.clone(),
                            None => format!(
                                "cd {} && exec \"${{SHELL:-/bin/sh}}\" -l",
                                shell_quote(&conn.root)
                            ),
                        });
                        ("ssh", args)
                    });
                let envs = conn
                    .password
                    .as_ref()
                    .map(password::Broker::askpass_envs)
                    .unwrap_or_default();
                let buffer = Arc::new(StdMutex::new(PtyBuffer::default()));
                let cwd = std::env::temp_dir();
                let pty = PtyBackend::spawn_command(
                    program,
                    &args,
                    &envs,
                    &cwd,
                    cols,
                    rows,
                    buffer.clone(),
                )?;
                let tid = uuid::Uuid::new_v4().to_string();
                conn.terminals.insert(
                    tid.clone(),
                    RemoteTerminal {
                        pty,
                        buffer,
                        offset: 0,
                    },
                );
                Ok(match tmux {
                    Some((session, _)) => json!({ "id": tid, "tmux": session }),
                    None => json!({ "id": tid }),
                })
            }
            "termRead" => {
                let tid = params["id"].as_str().context("ssh/terminal-not-found")?;
                let term = conn
                    .terminals
                    .get_mut(tid)
                    .context("ssh/terminal-not-found")?;
                let (next_offset, data, _) = term.buffer.lock().unwrap().read_since(term.offset);
                term.offset = next_offset;
                let running = term.pty.is_running();
                Ok(
                    json!({ "data": data, "running": running, "exitCode": if running { Value::Null } else { json!(0) } }),
                )
            }
            "termWrite" => {
                let tid = params["id"].as_str().context("ssh/terminal-not-found")?;
                let data = params["data"].as_str().unwrap_or("");
                let term = conn
                    .terminals
                    .get_mut(tid)
                    .context("ssh/terminal-not-found")?;
                term.pty.write(data.as_bytes())?;
                Ok(json!({}))
            }
            "termResize" => {
                let tid = params["id"].as_str().context("ssh/terminal-not-found")?;
                let cols = params["cols"].as_u64().unwrap_or(80).clamp(20, 500) as u16;
                let rows = params["rows"].as_u64().unwrap_or(24).clamp(5, 200) as u16;
                let term = conn
                    .terminals
                    .get_mut(tid)
                    .context("ssh/terminal-not-found")?;
                term.pty.resize(cols, rows)?;
                Ok(json!({}))
            }
            "termClose" => {
                let tid = params["id"].as_str().context("ssh/terminal-not-found")?;
                conn.terminals.remove(tid);
                Ok(json!({}))
            }
            _ => Err(anyhow!("ssh/unsupported-terminal-op: {op}")),
        }
    }
}

#[cfg(test)]
mod tests;

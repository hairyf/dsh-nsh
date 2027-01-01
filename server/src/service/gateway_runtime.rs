//! Lifetime of the optional desktop gateway. Discovery is read-only;
//! only the local UI's explicit enable action can reach this launcher.
use super::DshNshService;
use anyhow::{Context, Result, anyhow, bail, ensure};
use fs2::FileExt;
use serde::Deserialize;
use serde_json::{Value, json};
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;
use sysinfo::{Pid, ProcessesToUpdate, System};
use tokio::sync::Mutex;
use tokio::time::{Instant, sleep};

mod tunnel;

#[cfg(windows)]
mod private_dir;
#[cfg(windows)]
use private_dir::private_dir;

const FAILED: &str = "gateway/start-failed: pairing host could not start";
const BUSY: &str = "gateway/busy: another pairing host owns this directory";
const NODE: &str = "gateway/node-required: install Node.js 22 or later";

// Embed the complete standalone JS source, not paths into a development checkout.
macro_rules! files {
    ($($name:literal),+ $(,)?) => { &[$(($name, include_bytes!(concat!("../../../runtime/agent-host/", $name)) as &[u8])),+] };
}

const BUNDLE: &[(&str, &[u8])] = files![
    "LICENSE",
    "NOTICE.md",
    "package.json",
    "main.js",
    "host.js",
    "lib/gateway/gateway.js",
    "lib/gateway/account.js",
    "lib/gateway/noise.js",
    "lib/gateway/wire.js",
    "lib/gateway/relay.js",
];

#[derive(Clone, Default)]
pub(super) struct GatewayProcess(std::sync::Arc<Mutex<Option<OwnedHost>>>);

struct OwnedHost {
    tunnel: Option<tunnel::Tunnel>,
    child: Child,
    #[cfg(windows)]
    job: Option<std::os::windows::io::OwnedHandle>,
    bundle: Bundle,
    _lock: File,
}

impl Drop for OwnedHost {
    fn drop(&mut self) {
        self.tunnel.take();
        // A closed pipe also asks Node to exit if the entire application dies.
        drop(self.child.stdin.take());
        if !matches!(self.child.try_wait(), Ok(Some(_))) && self.child.kill().is_ok() {
            let _ = self.child.wait();
        }
        if let Some(root) = self.bundle.0.parent() {
            let path = root.join("host.json");
            if descriptor(&path).is_ok_and(|d| d.pid == self.child.id()) {
                let _ = fs::remove_file(path);
            }
        }
    }
}

#[cfg(unix)]
fn private_dir(root: &Path) -> io::Result<()> {
    use std::os::unix::fs::{DirBuilderExt, MetadataExt};
    unsafe extern "C" {
        fn geteuid() -> u32;
    }
    if let Err(err) = fs::DirBuilder::new().mode(0o700).create(root)
        && err.kind() != io::ErrorKind::AlreadyExists
    {
        return Err(err);
    }
    let meta = fs::symlink_metadata(root)?;
    // SAFETY: geteuid takes no arguments and has no failure case.
    if !meta.is_dir() || meta.mode() & 0o077 != 0 || meta.uid() != unsafe { geteuid() } {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(())
}

#[cfg(not(any(unix, windows)))]
fn private_dir(_: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

struct Bundle(PathBuf);

impl Bundle {
    fn extract(root: &Path) -> io::Result<Self> {
        let path = root.join(format!("runtime-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path)?;
        let bundle = Self(path);
        fs::create_dir_all(bundle.0.join("lib/gateway"))?;
        for (name, bytes) in BUNDLE {
            File::create_new(bundle.0.join(name))?.write_all(bytes)?;
        }
        Ok(bundle)
    }
}

impl Drop for Bundle {
    fn drop(&mut self) {
        // Only the fresh runtime-UUID directory created by extract(), never the
        // data directory (identity and trust survive app restarts).
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[derive(Deserialize)]
struct Descriptor {
    pid: u32,
    owner: String,
    #[serde(default, rename = "tunnelPort")]
    tunnel_port: u16,
}

fn descriptor(path: &Path) -> io::Result<Descriptor> {
    let meta = path.symlink_metadata()?;
    if !meta.is_file() || meta.len() > 4096 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let info: Descriptor = serde_json::from_slice(&fs::read(path)?)?;
    if info.owner != "dsh-nsh-pairing" || info.pid == 0 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(info)
}

fn reserve(root: &Path) -> Result<File> {
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(root.join("owner.lock"))
        .map_err(|_| anyhow!(FAILED))?;
    FileExt::try_lock_exclusive(&lock).map_err(|_| anyhow!(BUSY))?;
    let path = root.join("host.json");
    match descriptor(&path) {
        Ok(info) => {
            let pid = Pid::from_u32(info.pid);
            let mut system = System::new()?;
            system.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
            ensure!(system.process(pid).is_none(), BUSY);
            // Only an orphan with our explicit marker may be reclaimed.
            fs::remove_file(&path).map_err(|_| anyhow!(BUSY))?;
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(_) => bail!(BUSY),
    }
    Ok(lock)
}

fn allow_launch(selected: Option<OsString>) -> Result<()> {
    match selected {
        Some(dir) if dir == "off" => bail!("gateway/disabled: discovery disabled"),
        Some(_) => bail!("gateway/external: start the configured agent host separately"),
        None => Ok(()),
    }
}

fn launch(root: &Path, node: PathBuf) -> Result<OwnedHost> {
    let lock = reserve(root)?;
    ensure!(node.is_absolute(), NODE);
    // Version managers can put a forwarding executable on PATH. Launch the
    // actual Node binary so the supervised PID must match the descriptor PID.
    #[cfg(windows)]
    let node = {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        let output = Command::new(node)
            .env_clear()
            .env("SystemRoot", std::env::var_os("SystemRoot").context(NODE)?)
            .creation_flags(CREATE_NO_WINDOW)
            .args(["-p", "process.execPath"])
            .output()
            .context(NODE)?;
        ensure!(output.status.success(), NODE);
        let path = PathBuf::from(
            std::str::from_utf8(&output.stdout)
                .context(NODE)?
                .trim_end(),
        );
        ensure!(path.is_absolute() && path.is_file(), NODE);
        path
    };
    let bundle = Bundle::extract(root).map_err(|_| anyhow!(FAILED))?;
    let mut command = Command::new(node);
    // No inherited NODE_OPTIONS, profile paths, API keys, credentials or proxies.
    command
        .current_dir(root)
        .arg(bundle.0.join("main.js"))
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        command.creation_flags(CREATE_NO_WINDOW);
        if let Some(system_root) = std::env::var_os("SystemRoot") {
            command.env("SystemRoot", system_root);
        }
    }
    let child = command.spawn().map_err(|_| anyhow!(FAILED))?;
    let owned = OwnedHost {
        tunnel: None,
        child,
        bundle,
        _lock: lock,
        #[cfg(windows)]
        job: None,
    };
    #[cfg(windows)]
    let owned = {
        let mut owned = owned;
        owned.job =
            Some(crate::runtime::own_process_tree(&owned.child).map_err(|_| anyhow!(FAILED))?);
        owned
    };
    Ok(owned)
}

impl DshNshService {
    pub(super) async fn gateway_action(&self, action: &str, params: Value) -> Result<Value> {
        let state = match action {
            "remote/gatewaySessionAccess" => self.set_session_access(params).await?,
            "remote/gatewayStart" => self.start_gateway().await?,
            "remote/gatewayTunnel" => {
                let mut slot = self.gateway_process.0.lock().await;
                let host = slot.as_mut().context("gateway/owned-host-required")?;
                ensure!(host.child.try_wait()?.is_none(), FAILED);
                let tunnel = host.tunnel.as_mut().context(FAILED)?;
                tunnel.configure(&params).await?;
                // All routes share the host's one-time code. Only renew it explicitly.
                let mut state = self.gateway("remote/gatewayStatus", json!({})).await?;
                if params["mode"] != "stop" && state["pairing"].is_null() {
                    state = self.gateway("remote/gatewayPair", json!({})).await?;
                }
                return tunnel.view(state);
            }
            _ => self.gateway(action, params).await?,
        };
        let mut slot = self.gateway_process.0.lock().await;
        if let Some(host) = slot.as_mut() {
            if host.child.try_wait()?.is_some() {
                slot.take();
            } else if let Some(tunnel) = &host.tunnel {
                return tunnel.view(state);
            }
        }
        Ok(state)
    }

    // Only an owned child can receive an access grant. The RPC accepts no port or token.
    pub(super) async fn set_session_access(&self, params: Value) -> Result<Value> {
        let _guard = self.lifecycle.lock().await;
        let id = params["id"]
            .as_str()
            .filter(|id| id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit()))
            .context("gateway/bad-device")?;
        let allow = params["enabled"].as_bool().context("gateway/bad-request")?;
        let target = if allow {
            let st = self.runtime.status();
            ensure!(
                st.connected
                    && st.dsh_pid.is_some()
                    && self.active_gateway.lock().unwrap().is_none(),
                "gateway/local-runtime-required"
            );
            let url = url::Url::parse(st.dsh_url.as_deref().context("gateway/no-runtime")?)?;
            ensure!(
                url.scheme() == "http" && url.host_str() == Some("127.0.0.1"),
                "gateway/not-local"
            );
            json!({"port":url.port().context("gateway/no-port")?, "token":self.runtime.launch_token().context("gateway/no-token")?})
        } else {
            Value::Null
        };
        self.send_grant(json!({"id":id, "target":target})).await?;
        self.gateway("remote/gatewayStatus", json!({})).await
    }

    pub(super) async fn send_grant(&self, message: Value) -> Result<()> {
        self.gateway_process.send(message).await
    }
}

impl GatewayProcess {
    pub(super) async fn send(&self, message: Value) -> Result<()> {
        use std::io::BufRead;
        let mut slot = self.0.lock().await;
        let Some(host) = slot.as_mut() else {
            ensure!(
                message["id"].is_null() && message["account"].is_null(),
                "gateway/owned-host-required"
            );
            return Ok(());
        };
        let mut input = host.child.stdin.take().context(FAILED)?;
        let output = host.child.stdout.take().context(FAILED)?;
        let task = tokio::task::spawn_blocking(move || -> io::Result<_> {
            writeln!(input, "{message}")?;
            input.flush()?;
            let mut reader = io::BufReader::new(output);
            let mut ack = String::new();
            reader.read_line(&mut ack)?;
            Ok((input, reader.into_inner(), ack))
        });
        if let Ok(Ok(Ok((input, output, ack)))) =
            tokio::time::timeout(Duration::from_secs(3), task).await
            && matches!(ack.trim(), "ok" | "denied")
        {
            host.child.stdin = Some(input);
            host.child.stdout = Some(output);
            ensure!(ack.trim() == "ok", "gateway/access-denied");
            return Ok(());
        }
        slot.take(); // Fail closed on lost acknowledgement, including revocation.
        bail!(FAILED)
    }
}

impl DshNshService {
    pub(super) async fn start_gateway(&self) -> Result<Value> {
        allow_launch(std::env::var_os("DSH_NSH_AGENT_HOST_DIR"))?;
        let mut slot = self.gateway_process.0.lock().await;
        let root = self.agent_host_dir();
        ensure!(root.is_absolute(), FAILED);
        fs::create_dir_all(self.store.root()).map_err(|_| anyhow!(FAILED))?;
        private_dir(&root).map_err(|_| anyhow!("{FAILED} (private directory)"))?;
        if let Ok(state) = self.gateway("remote/gatewayStatus", json!({})).await {
            return Ok(state);
        }
        if let Some(owned) = slot.as_mut() {
            ensure!(
                owned
                    .child
                    .try_wait()
                    .map_err(|_| anyhow!(FAILED))?
                    .is_some(),
                BUSY
            );
            slot.take();
        }
        crate::tools::ensure_node(&self.dsh_home).await?;
        let mut owned = launch(&root, crate::tools::node(&self.dsh_home))?;
        let deadline = Instant::now() + Duration::from_secs(8);
        let path = root.join("host.json");
        loop {
            if let Some(status) = owned.child.try_wait().map_err(|_| anyhow!(FAILED))? {
                if status.code() == Some(22) {
                    bail!(NODE);
                }
                bail!("{FAILED} (child exited: {status})");
            }
            if let Ok(info) = descriptor(&path)
                && info.pid == owned.child.id()
                && info.tunnel_port != 0
            {
                owned.tunnel =
                    Some(tunnel::Tunnel::new(&self.dsh_home, &root, info.tunnel_port).await?);
                break;
            }
            ensure!(Instant::now() < deadline, "{FAILED} (startup timeout)");
            sleep(Duration::from_millis(50)).await;
        }
        let state = self.gateway("remote/gatewayStatus", json!({})).await?;
        *slot = Some(owned);
        Ok(state)
    }
}

#[cfg(test)]
mod tests;

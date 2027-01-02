mod api_only;
mod browser_agent;
mod bundled_skills;
mod credential_lock;
#[cfg(any(test, target_os = "ios"))]
mod ios;
pub(crate) mod managed;
mod oauth;

use crate::inject;
use crate::install::build_dsh_command;
use crate::types::{DshBinaryInfo, RuntimePhase, RuntimeStatus};
use anyhow::{Context, Result, anyhow, bail};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, ExitStatus, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, mpsc};
use std::time::{Duration, Instant};
use sysinfo::{Pid, System};
use tokio::time::timeout;
use url::Url;

#[cfg(target_os = "ios")]
pub fn ios_runtime_dir(home: &Path) -> PathBuf {
    ios::runtime_dir(home)
}

#[cfg(target_os = "ios")]
pub fn ios_runtime_available() -> bool {
    ios::available()
}

#[cfg(target_os = "ios")]
pub(crate) fn ios_installed(root: &Path) -> bool {
    ios::archive::installed(root)
}

#[cfg(target_os = "ios")]
pub(crate) async fn wait_ios_stopped() -> Result<()> {
    ios::wait_stopped().await
}

#[cfg(target_os = "ios")]
pub fn set_ios_foreground(foreground: bool) {
    ios::set_foreground(foreground);
}

// A native host can exit without dropping JS-owned Rust objects. The kernel
// still closes its private handle, including during a failed launch.
#[cfg(windows)]
pub(crate) fn own_process_tree(
    child: &impl std::os::windows::io::AsRawHandle,
) -> std::io::Result<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::*;
    // SAFETY: no name or security descriptor; the non-inheritable handle is
    // transferred to OwnedHandle once. Both handles stay live through assignment.
    unsafe {
        let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if handle.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(handle);
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            handle,
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&info).cast(),
            std::mem::size_of_val(&info) as u32,
        ) == 0
            || AssignProcessToJobObject(handle, child.as_raw_handle()) == 0
        {
            return Err(std::io::Error::last_os_error());
        }
        Ok(job)
    }
}

pub const OFFICIAL_NSH_BUNDLES: &[&str] = &[
    "@deepseek-ai/dsh-base",
    "@deepseek-ai/dsh-web-app",
    "@deepseek-ai/dsh-timeline",
    "@deepseek-ai/dsh-client-ui-connectors",
    "@deepseek-ai/dsh-experimental-terminal-bundle",
    "@deepseek-ai/dsh-experimental-session-search",
    "@deepseek-ai/dsh-experimental-plugin-market-bundle",
    "@deepseek-ai/dsh-client-ui-exec-host",
    "@deepseek-ai/dsh-session-auto-resume",
    "@deepseek-ai/dsh-experimental-voice-input-bundle",
    "@deepseek-ai/dsh-read-aloud-bundle",
    "@deepseek-ai/dsh-experimental-cot-translation-bundle",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeRecord {
    pub pid: u32,
    pub profile: String,
    pub host_url: String,
    pub safe_mode: bool,
    pub started_at: u64,
}

#[derive(Clone)]
pub struct LaunchedDsh {
    pub base_url: String,
    pub launch_token: String,
    pub pid: u32,
    pub binary: DshBinaryInfo,
}

#[derive(Clone, Serialize)]
pub struct RuntimeProgress {
    pub stage: String,
    pub percent: u8,
    pub message: String,
}

// Increment when an attached session needs additional workspace routes.
const WORKSPACE_API_VERSION: u32 = 4;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SharedRuntimeEndpoint {
    pid: u32,
    profile: String,
    host_url: String,
    launch_token: String,
    safe_mode: bool,
    #[serde(default)]
    api_only: bool,
    #[serde(default)]
    ssh_password_hosts: bool,
    #[serde(default)]
    workspace_api_version: u32,
    dsh_bin: String,
    dsh_version: Option<String>,
    #[serde(default)]
    bundled_skill_dir: Option<PathBuf>,
    started_at: u64,
}

static SLOT_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug)]
pub(crate) struct StartupExit(ExitStatus);

impl std::fmt::Display for StartupExit {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        #[cfg(windows)]
        if self.is_access_violation() {
            return f.write_str("DSH exited early with an access violation (0xC0000005)");
        }
        write!(f, "dsh exited early with {}", self.0)
    }
}

impl std::error::Error for StartupExit {}

#[cfg(windows)]
impl StartupExit {
    pub(crate) fn is_access_violation(&self) -> bool {
        self.0.code() == Some(windows_sys::Win32::Foundation::STATUS_ACCESS_VIOLATION)
    }
}

pub struct RuntimeSupervisor {
    pub(crate) logs: std::sync::Arc<crate::diagnostics::Logs>,
    dsh_home: PathBuf,
    profile: String,
    client: Option<String>,
    start_gate: tokio::sync::Mutex<()>,
    source_changed: tokio::sync::watch::Sender<()>,
    progress: Mutex<Option<RuntimeProgress>>,
    child: Mutex<Option<Child>>,
    attached_pid: Mutex<Option<u32>>,
    #[cfg(windows)]
    job: Mutex<Option<std::os::windows::io::OwnedHandle>>,
    lock_file: Mutex<Option<File>>,
    runtime_lease: Mutex<Option<File>>,
    record_path: Mutex<Option<PathBuf>>,
    shared_secret_path: Mutex<Option<PathBuf>>,
    bundled_skill_dir: Mutex<Option<PathBuf>>,
    launch_token: Mutex<Option<String>>,
    status: Mutex<RuntimeStatus>,
}

fn sanitize_client_tag(client: Option<String>) -> Option<String> {
    let raw = client?;
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() || trimmed == "app" {
        return None;
    }
    if trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        Some(trimmed)
    } else {
        None
    }
}

impl RuntimeSupervisor {
    pub fn new(dsh_home: PathBuf, profile: String, server_port: u16) -> Self {
        Self::new_for_client(dsh_home, profile, server_port, None)
    }

    pub fn new_for_client(
        dsh_home: PathBuf,
        profile: String,
        server_port: u16,
        client: Option<String>,
    ) -> Self {
        Self {
            logs: std::sync::Arc::new(crate::diagnostics::Logs::new(&dsh_home)),
            dsh_home,
            profile: profile.clone(),
            client: sanitize_client_tag(client),
            start_gate: tokio::sync::Mutex::new(()),
            source_changed: tokio::sync::watch::channel(()).0,
            progress: Mutex::new(None),
            child: Mutex::new(None),
            attached_pid: Mutex::new(None),
            #[cfg(windows)]
            job: Mutex::new(None),
            lock_file: Mutex::new(None),
            runtime_lease: Mutex::new(None),
            record_path: Mutex::new(None),
            shared_secret_path: Mutex::new(None),
            bundled_skill_dir: Mutex::new(None),
            launch_token: Mutex::new(None),
            status: Mutex::new(RuntimeStatus {
                phase: RuntimePhase::Stopped,
                profile,
                server_url: format!("http://127.0.0.1:{server_port}"),
                server_port,
                dsh_url: None,
                dsh_bin: None,
                dsh_version: None,
                dsh_pid: None,
                safe_mode: false,
                connected: false,
                last_error: None,
                engine_mismatch: None,
                installation: None,
                startup_log: Vec::new(),
            }),
        }
    }

    pub fn dsh_home(&self) -> &Path {
        &self.dsh_home
    }

    pub fn profile(&self) -> &str {
        &self.profile
    }

    pub(crate) fn bundled_skill_dir(&self) -> Option<PathBuf> {
        self.bundled_skill_dir.lock().unwrap().clone()
    }

    pub fn status(&self) -> RuntimeStatus {
        #[cfg(target_os = "ios")]
        {
            // The app PID survives a NodeMobile exit. Only the owning local
            // supervisor has a host URL, never a remote-only connection.
            let mut st = self.status.lock().unwrap();
            if st.dsh_url.is_some() && !ios::running() {
                self.logs
                    .record(crate::diagnostics::Event::RuntimeExited { exit: None });
                st.connected = false;
                st.phase = RuntimePhase::Error;
                st.last_error = Some("The local iOS runtime exited.".to_owned());
                st.dsh_pid = None;
                st.dsh_url = None;
                self.launch_token.lock().unwrap().take();
            }
        }
        // Never wait behind stop(), which may be reaping the child on a worker thread.
        if let Ok(mut guard) = self.child.try_lock()
            && let Some(child) = guard.as_mut()
            && let Ok(Some(exit)) = child.try_wait()
        {
            let mut st = self.status.lock().unwrap();
            if st.connected {
                self.logs
                    .record(crate::diagnostics::Event::RuntimeExited { exit: exit.code() });
                st.connected = false;
                st.phase = RuntimePhase::Error;
                st.last_error = Some(format!("DSH exited with {exit}"));
                st.dsh_pid = None;
                st.dsh_url = None;
            }
        }
        if let Ok(mut attached) = self.attached_pid.try_lock()
            && let Some(pid) = *attached
            && !is_pid_alive(pid)
        {
            *attached = None;
            self.logs
                .record(crate::diagnostics::Event::RuntimeExited { exit: None });
            let mut st = self.status.lock().unwrap();
            st.connected = false;
            st.phase = RuntimePhase::Stopped;
            st.dsh_pid = None;
            st.dsh_url = None;
        }
        self.status.lock().unwrap().clone()
    }

    pub fn set_server_port(&self, port: u16) {
        let mut st = self.status.lock().unwrap();
        st.server_port = port;
        st.server_url = format!("http://127.0.0.1:{port}");
    }

    pub fn set_connected(&self, connected: bool) {
        let mut st = self.status.lock().unwrap();
        if connected != st.connected {
            self.logs
                .record(crate::diagnostics::Event::Connection(connected));
        }
        st.connected = connected;
        if connected {
            st.phase = if st.safe_mode {
                RuntimePhase::SafeMode
            } else {
                RuntimePhase::Ready
            };
            st.last_error = None;
            st.engine_mismatch = None;
            st.installation = None;
            *self.progress.lock().unwrap() = None;
        }
    }

    pub fn startup_progress(&self) -> Option<RuntimeProgress> {
        self.progress.lock().unwrap().clone()
    }

    pub(crate) fn refresh_install_source(&self) {
        self.source_changed.send_replace(());
    }

    pub(crate) fn restore_remote_status(&self, previous: RuntimeStatus) {
        *self.status.lock().unwrap() = previous;
    }

    pub(crate) fn clear_installation(&self) {
        let mut status = self.status.lock().unwrap();
        status.dsh_bin = None;
        status.dsh_version = None;
    }

    // Windows can close the socket before the process handle signals exit.
    // Only wait on failure, and only for the child that supplied this URL.
    pub(crate) async fn check_handshake<T>(&self, pid: u32, result: Result<T>) -> Result<T> {
        #[cfg(target_os = "ios")]
        if result.is_err() || !ios::running() {
            self.stop()?;
            self.record_error("Could not connect to the local DSH runtime.");
            bail!("Could not connect to the local DSH runtime.");
        }
        let deadline = Instant::now() + Duration::from_millis(250);
        loop {
            let exit = {
                let mut guard = self.child.lock().unwrap();
                let Some(child) = guard.as_mut().filter(|child| child.id() == pid) else {
                    break;
                };
                child.try_wait().ok().flatten()
            };
            if let Some(status) = exit {
                let exit = StartupExit(status);
                self.stop()?;
                self.record_error(&exit.to_string());
                return Err(exit.into());
            }
            if !cfg!(windows) || result.is_ok() || Instant::now() >= deadline {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        result.inspect_err(|_| self.record_startup_failure())
    }

    // Never forward raw HTTP errors, process output or registry URLs to a client.
    pub fn record_startup_failure(&self) {
        let mut st = self.status.lock().unwrap();
        if st.phase != RuntimePhase::Error {
            let message = match st.phase {
                RuntimePhase::Downloading if cfg!(target_os = "ios") => {
                    "Could not set up the bundled iOS runtime."
                }
                RuntimePhase::Detecting => "Could not locate or prepare the DSH runtime.",
                RuntimePhase::Downloading if cfg!(target_os = "android") => {
                    "Could not set up the bundled Android runtime."
                }
                RuntimePhase::Downloading => {
                    match st.installation.as_ref().map(|info| info.component.as_str()) {
                        Some("node") => "Could not install Node.js and npm.",
                        Some("pnpm") => "Could not install pnpm.",
                        _ => "Could not install DSH. Check the network and retry.",
                    }
                }
                RuntimePhase::Starting => "Could not launch DSH. Check the executable and profile.",
                RuntimePhase::Ready | RuntimePhase::SafeMode => {
                    "Could not connect to the local DSH runtime."
                }
                _ => "DSH startup failed.",
            };
            st.phase = RuntimePhase::Error;
            st.last_error = Some(message.to_owned());
        }
        st.connected = false;
        *self.progress.lock().unwrap() = None;
    }

    pub fn launch_token(&self) -> Option<String> {
        self.launch_token.lock().unwrap().clone()
    }

    pub fn ensure_profile_initialized(&self, safe_mode: bool) -> Result<String> {
        let target_profile = if safe_mode {
            format!("{}-safe", self.profile)
        } else {
            self.profile.clone()
        };
        ensure_nsh_profile_dir(&self.dsh_home, &target_profile, safe_mode)?;
        Ok(target_profile)
    }

    pub async fn ensure_started(
        &self,
        safe_mode: bool,
        on_progress: impl Fn(&str, u8, &str),
    ) -> Result<LaunchedDsh> {
        let _guard = self.start_gate.lock().await;
        let result = self
            .launch(safe_mode, |stage, percent, message| {
                let mut progress = self.progress.lock().unwrap();
                let changed = progress
                    .as_ref()
                    .is_none_or(|previous| previous.stage != stage);
                *progress = Some(RuntimeProgress {
                    stage: stage.to_owned(),
                    percent,
                    message: message.to_owned(),
                });
                drop(progress);
                if changed {
                    self.logs.record(crate::diagnostics::Event::Stage {
                        update: false,
                        stage: stage.into(),
                    });
                }
                on_progress(stage, percent, message);
            })
            .await;
        if let Err(ref err) = result {
            let progress = self.startup_progress();
            let stage = progress
                .as_ref()
                .map_or("start", |step| step.stage.as_str());
            self.logs.startup_failed(stage, err);
            eprintln!("[dsh-nsh] local runtime startup failed: {err:#}");
            if let Some(failure) = err.downcast_ref::<crate::install::NpmFailure>() {
                self.record_error(&failure.to_string());
            } else if let Some(mismatch) = err.downcast_ref::<crate::types::EngineMismatch>() {
                let mut st = self.status.lock().unwrap();
                st.phase = RuntimePhase::Error;
                st.engine_mismatch = Some(mismatch.clone());
                st.installation = None;
                st.last_error = Some(mismatch.to_string());
            }
            self.record_startup_failure();
        }
        result
    }

    async fn try_attach_shared(
        &self,
        active_profile: &str,
        safe_mode: bool,
    ) -> Option<LaunchedDsh> {
        let path = shared_endpoint_path(&self.dsh_home, active_profile);
        let raw = fs::read_to_string(&path).ok()?;
        let ep: SharedRuntimeEndpoint = serde_json::from_str(&raw).ok()?;
        if !ep.api_only || ep.profile != active_profile || ep.safe_mode != safe_mode {
            return None;
        }
        if !ep
            .dsh_version
            .as_deref()
            .is_some_and(crate::install::supported_engine)
        {
            return None;
        }
        let selected = crate::install::explicit_dsh()
            .or_else(|| crate::install::selected_update(&self.dsh_home));
        if selected.is_some_and(|path| path != Path::new(&ep.dsh_bin)) {
            return None;
        }
        // Older hosts lack some workspace routes. Leave them running and
        // use the separate slot.
        if !safe_mode
            && !(ep.ssh_password_hosts && ep.workspace_api_version >= WORKSPACE_API_VERSION)
            && inject::registry::exec_host_enabled(&self.dsh_home, active_profile)
        {
            return None;
        }
        let parsed = Url::parse(&ep.host_url).ok()?;
        if !is_loopback_url(&parsed) || ep.launch_token.trim().is_empty() || !is_pid_alive(ep.pid) {
            return None;
        }
        let reachable = timeout(
            Duration::from_secs(3),
            crate::connection::DshConnection::connect(&ep.host_url, &ep.launch_token, false),
        )
        .await;
        if !matches!(reachable, Ok(Ok(_))) {
            return None;
        }

        *self.attached_pid.lock().unwrap() = Some(ep.pid);
        *self.bundled_skill_dir.lock().unwrap() = ep.bundled_skill_dir;
        *self.launch_token.lock().unwrap() = Some(ep.launch_token.clone());
        {
            let mut st = self.status.lock().unwrap();
            st.phase = if safe_mode {
                RuntimePhase::SafeMode
            } else {
                RuntimePhase::Ready
            };
            st.profile = active_profile.to_owned();
            st.dsh_url = Some(ep.host_url.clone());
            st.dsh_bin = Some(ep.dsh_bin.clone());
            st.dsh_version = ep.dsh_version.clone();
            st.dsh_pid = Some(ep.pid);
            st.safe_mode = safe_mode;
            st.last_error = None;
        }
        Some(LaunchedDsh {
            base_url: ep.host_url,
            launch_token: ep.launch_token,
            pid: ep.pid,
            binary: DshBinaryInfo {
                path: ep.dsh_bin,
                source: "shared".to_owned(),
                version: ep.dsh_version,
            },
        })
    }

    #[cfg(target_os = "ios")]
    async fn launch(
        &self,
        safe_mode: bool,
        on_progress: impl Fn(&str, u8, &str),
    ) -> Result<LaunchedDsh> {
        let st = self.status();
        if st.safe_mode == safe_mode
            && st.phase != RuntimePhase::Error
            && let (Some(base_url), Some(launch_token), Some(path)) =
                (st.dsh_url, self.launch_token(), st.dsh_bin)
        {
            return Ok(LaunchedDsh {
                base_url,
                launch_token,
                pid: std::process::id(),
                binary: DshBinaryInfo {
                    path,
                    source: "bundled-ios".to_owned(),
                    version: st.dsh_version,
                },
            });
        }
        self.stop()?;
        self.update_phase(RuntimePhase::Downloading, safe_mode, None);
        on_progress("detect", 0, "checking bundled iOS runtime");
        anyhow::ensure!(ios::available(), "The bundled iOS runtime is missing");
        let profile = self.ensure_profile_initialized(safe_mode)?;
        if !safe_mode {
            let dir = self.dsh_home.join("profiles").join(&profile);
            crate::plugin_guard::disable_incompatible(&dir, ios::DSH_VERSION).await?;
        }
        self.prepare_credential_lock()
            .await
            .inspect_err(|error| self.record_error(error))
            .map_err(|message| anyhow!(message))?;
        let host = ios::start(
            &self.dsh_home,
            &profile,
            safe_mode,
            |stage, percent, message| {
                if stage == "start" {
                    self.update_phase(RuntimePhase::Starting, safe_mode, None);
                }
                on_progress(stage, percent, message);
            },
        )
        .await?;
        // The server still needs to exchange the token and load the inventory
        // before set_connected(true) can mark this session ready.
        let mut st = self.status.lock().unwrap();
        *self.launch_token.lock().unwrap() = Some(host.launch_token.clone());
        st.profile = profile;
        st.dsh_url = Some(host.base_url.clone());
        st.dsh_pid = Some(host.pid);
        st.dsh_bin = Some(host.binary.path.clone());
        st.dsh_version = host.binary.version.clone();
        Ok(host)
    }

    #[cfg(not(target_os = "ios"))]
    async fn launch(
        &self,
        safe_mode: bool,
        on_progress: impl Fn(&str, u8, &str),
    ) -> Result<LaunchedDsh> {
        {
            let mut guard = self.child.lock().unwrap();
            if let Some(child) = guard.as_mut()
                && child.try_wait()?.is_none()
            {
                let st = self.status.lock().unwrap().clone();
                if st.safe_mode == safe_mode
                    && st.phase != RuntimePhase::Error
                    && let (Some(url), Some(tok), Some(bin)) =
                        (st.dsh_url, self.launch_token(), st.dsh_bin)
                {
                    return Ok(LaunchedDsh {
                        base_url: url,
                        launch_token: tok,
                        pid: child.id(),
                        binary: DshBinaryInfo {
                            path: bin,
                            source: "running".to_owned(),
                            version: st.dsh_version,
                        },
                    });
                }
            }
        }
        {
            let attached = *self.attached_pid.lock().unwrap();
            if let Some(pid) = attached
                && is_pid_alive(pid)
            {
                let st = self.status.lock().unwrap().clone();
                if st.safe_mode == safe_mode
                    && st.phase != RuntimePhase::Error
                    && let (Some(url), Some(tok), Some(bin)) =
                        (st.dsh_url, self.launch_token(), st.dsh_bin)
                {
                    return Ok(LaunchedDsh {
                        base_url: url,
                        launch_token: tok,
                        pid,
                        binary: DshBinaryInfo {
                            path: bin,
                            source: "shared".to_owned(),
                            version: st.dsh_version,
                        },
                    });
                }
            }
        }

        // A dead child, mode switch or failed handshake must not retain the old lock/token.
        self.stop()?;
        let active_profile = self.ensure_profile_initialized(safe_mode)?;

        // First try to attach to an already-running shared DSH host for this profile.
        self.update_phase(RuntimePhase::Detecting, safe_mode, None);
        on_progress("detect", 0, "checking for running DSH instance");
        if let Some(shared) = self.try_attach_shared(&active_profile, safe_mode).await {
            on_progress("connect", 0, "attached to shared DSH runtime");
            return Ok(shared);
        }

        // Only restart provisioning on a deliberate source change. Once a binary
        // is ready this receiver is gone, so a late click cannot stop a host.
        let mut source = self.source_changed.subscribe();
        let binary = loop {
            tokio::select! {
                biased;
                _ = source.changed() => continue,
                result = self.prepare_binary(safe_mode, &on_progress) => break result?,
            }
        };
        if let Some(info) = self.status.lock().unwrap().installation.as_mut() {
            info.component = "dsh".to_owned();
            info.transfer = None;
        }

        self.update_phase(RuntimePhase::Starting, safe_mode, None);
        let lease = managed::binary_lease(&self.dsh_home, Path::new(&binary.path))?;
        on_progress("start", 0, "starting local DSH runtime");

        // Coordinate a single shared DSH host per profile across processes.
        // If another process holds the primary lock while starting up, wait briefly
        // and attach to its published shared endpoint. If it never publishes one
        // (e.g. an older binary), fall back to a guaranteed-unique slot.
        let mut owned_shared_lock: Option<(File, PathBuf)> = None;
        let primary_name = format!("runtime-{active_profile}.lock");
        let wait_deadline = Instant::now() + Duration::from_secs(8);
        loop {
            match self.open_lock(&primary_name)? {
                Some(lock) => {
                    let rec = runtime_record_path_for(&self.dsh_home, self.client.as_deref());
                    owned_shared_lock = Some((lock, rec));
                    break;
                }
                None => {
                    if let Some(shared) = self.try_attach_shared(&active_profile, safe_mode).await {
                        on_progress("connect", 99, "attached to shared DSH runtime");
                        return Ok(shared);
                    }
                    if Instant::now() >= wait_deadline {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
            }
        }
        let (lock, rec_path, is_shared_owner) = match owned_shared_lock {
            Some((lock, rec)) => (lock, rec, true),
            None => {
                let (lock, rec) = self.acquire_slot(&active_profile)?;
                (lock, rec, false)
            }
        };

        if !safe_mode {
            let profile = self.dsh_home.join("profiles").join(&active_profile);
            if is_shared_owner && active_profile == crate::DEFAULT_PROFILE {
                inject::registry::migrate_profile(&profile).await?;
            }
            if let Err(error) = crate::service::repair_profile(&self.dsh_home, &profile).await {
                eprintln!("[dsh-nsh] plugin profile repair failed: {error:#}");
            }
            crate::plugin_guard::disable_incompatible(
                &profile,
                binary.version.as_deref().unwrap_or("unknown"),
            )
            .await?;
        }

        self.prepare_credential_lock()
            .await
            .inspect_err(|error| self.record_error(error))
            .map_err(|message| anyhow!(message))?;
        let bin_path = PathBuf::from(&binary.path);
        let mut cmd = build_dsh_command(&bin_path, &self.dsh_home);
        crate::tools::configure(&self.dsh_home, &mut cmd)?;
        cmd.env_remove("DSH_PROFILE_DIR")
            .env_remove("DSH_PROFILE")
            .env_remove("DSH_WEB_URL")
            .env_remove("DSH_SESSION_ID")
            .env("DSH_HOME", &self.dsh_home)
            .args(["--profile", &active_profile]);
        let ssh_password_hosts =
            configure_overlays(&mut cmd, &self.dsh_home, &active_profile, safe_mode)?;
        let bundled_skill_dir = bundled_skills::configure(
            &mut cmd,
            &self.dsh_home,
            &binary.source,
            safe_mode,
            std::env::var_os("DSH_BUNDLED_SKILL_DIR"),
        )
        .unwrap_or_else(|error| {
            eprintln!("[dsh-nsh] bundled skills unavailable: {error:#}");
            None
        });
        api_only::configure(&mut cmd, &self.dsh_home, &active_profile)?;
        cmd.args(["--no-open", "--host", "127.0.0.1", "--port", "0"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let child = cmd.spawn();
        #[cfg(target_os = "android")]
        if matches!(&child, Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied) {
            self.record_error("Android denied execution of the local runtime.");
        }
        let child = child.with_context(|| format!("failed to spawn dsh at {}", binary.path))?;
        let mut pending = PendingChild(Some(child));
        let child = pending.0.as_mut().unwrap();
        #[cfg(windows)]
        let job = own_process_tree(child).context("cannot supervise the DSH child process")?;
        let pid = child.id();

        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| anyhow!("failed to capture dsh stdout"))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| anyhow!("failed to capture dsh stderr"))?;

        // A login line contains a bearer token. Keep child output out of all snapshots/events.
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        std::thread::spawn(move || read_login(stdout, tx));
        let (hint_tx, hint_rx) = mpsc::channel();
        std::thread::spawn(move || read_launch_hint(stderr, hint_tx));

        let launch_started = Instant::now();
        let mut last_progress = launch_started;
        let mut stage = "start";
        let (base_url, launch_token) = loop {
            let disconnected = match timeout(Duration::from_millis(120), rx.recv()).await {
                Ok(Some(LaunchEvent::Login(url, token))) => break (url, token),
                Ok(Some(LaunchEvent::Progress(next, message))) => {
                    last_progress = Instant::now();
                    if stage != next {
                        stage = next;
                        on_progress(stage, 0, message);
                    }
                    false
                }
                Ok(None) => true,
                Err(_) => false,
            };
            let hint = |wait| launch_hint(&hint_rx, wait);
            if let Some(exit) = child.try_wait()? {
                let error = match hint(Duration::from_millis(150)) {
                    Some(message) => anyhow!(message),
                    None => anyhow!(StartupExit(exit)),
                };
                let message = format!("{error} (stage: {stage})");
                let error = error.context(message);
                self.record_error(&error.to_string());
                return Err(error);
            }
            let failure = hint(Duration::ZERO).map(String::from).or_else(|| {
                launch_wait_failure(
                    disconnected,
                    launch_started.elapsed(),
                    last_progress.elapsed(),
                )
            });
            if let Some(reason) = failure {
                stop_child(child);
                let msg = hint(Duration::from_millis(150))
                    .map(String::from)
                    .unwrap_or(reason);
                let msg = format!("{msg} (stage: {stage})");
                self.record_error(&msg);
                bail!("{msg}");
            }
        };

        let record = RuntimeRecord {
            pid,
            profile: active_profile.clone(),
            host_url: base_url.clone(),
            safe_mode,
            started_at: crate::types::now_ms(),
        };
        let bytes = serde_json::to_vec_pretty(&record)?;
        let _ = crate::store::write_atomic(&rec_path, &bytes, false);

        *self.bundled_skill_dir.lock().unwrap() = bundled_skill_dir;
        if is_shared_owner {
            let secret_path = shared_endpoint_path(&self.dsh_home, &active_profile);
            let endpoint = SharedRuntimeEndpoint {
                pid,
                profile: active_profile.clone(),
                host_url: base_url.clone(),
                launch_token: launch_token.clone(),
                safe_mode,
                api_only: true,
                ssh_password_hosts,
                workspace_api_version: WORKSPACE_API_VERSION,
                dsh_bin: binary.path.clone(),
                dsh_version: binary.version.clone(),
                bundled_skill_dir: self.bundled_skill_dir(),
                started_at: record.started_at,
            };
            if let Ok(secret_bytes) = serde_json::to_vec_pretty(&endpoint)
                && crate::store::write_atomic(&secret_path, &secret_bytes, true).is_ok()
            {
                *self.shared_secret_path.lock().unwrap() = Some(secret_path);
            }
        }

        *self.attached_pid.lock().unwrap() = None;
        *self.lock_file.lock().unwrap() = Some(lock);
        *self.runtime_lease.lock().unwrap() = lease;
        *self.record_path.lock().unwrap() = Some(rec_path);
        #[cfg(windows)]
        {
            *self.job.lock().unwrap() = Some(job);
        }
        *self.child.lock().unwrap() = pending.0.take();
        *self.launch_token.lock().unwrap() = Some(launch_token.clone());
        {
            let mut st = self.status.lock().unwrap();
            st.phase = if safe_mode {
                RuntimePhase::SafeMode
            } else {
                RuntimePhase::Ready
            };
            st.profile = active_profile;
            st.dsh_url = Some(base_url.clone());
            st.dsh_bin = Some(binary.path.clone());
            st.dsh_version = binary.version.clone();
            st.dsh_pid = Some(pid);
            st.safe_mode = safe_mode;
            st.last_error = None;
        }

        on_progress("connect", 0, "connecting to local DSH runtime");
        Ok(LaunchedDsh {
            base_url,
            launch_token,
            pid,
            binary,
        })
    }

    pub(crate) fn owns_engine(&self, pid: Option<u32>) -> bool {
        self.child
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|child| Some(child.id()) == pid)
    }

    #[cfg(not(target_os = "ios"))]
    async fn prepare_binary(
        &self,
        safe_mode: bool,
        progress: &impl Fn(&str, u8, &str),
    ) -> Result<DshBinaryInfo> {
        let prefs = crate::environment::load(&self.dsh_home);
        let history = std::sync::OnceLock::new();
        let report = |stage: &str, percent: u8, message: &str| {
            let source = match stage {
                "metadata" => Some("pypi"),
                "extract" if crate::offline::BUNDLE.is_some() => Some("bundled"),
                "npm-source" | "tools-node" | "tools-pnpm" => Some(message),
                _ => None,
            };
            if let Some(source) = source {
                let component = match stage {
                    "tools-node" => "node",
                    "tools-pnpm" => "pnpm",
                    _ => "dsh",
                };
                let (previous, existing) = history.get_or_init(|| {
                    // Consult file metadata only. DSH owns the configuration and credentials.
                    let configured = [".credentials.yaml", "settings.yaml", "cordis.patch.yml"]
                        .iter()
                        .any(|file| {
                            self.dsh_home
                                .join(file)
                                .metadata()
                                .is_ok_and(|m| m.is_file() && m.len() > 3)
                        });
                    let installed = crate::install::detect_dsh(&self.dsh_home).is_some();
                    let previous = if installed {
                        None
                    } else {
                        crate::install::previous_version(&self.dsh_home)
                    };
                    (previous, configured || installed)
                });
                self.status.lock().unwrap().installation =
                    Some(crate::types::RuntimeInstallation {
                        version: crate::install::DSH_VERSION.to_owned(),
                        source: source.to_owned(),
                        previous_version: previous.clone(),
                        existing: *existing,
                        component: component.to_owned(),
                        install_source: prefs.install_source,
                        registry: prefs.registry.clone(),
                        node_mirror: prefs.node_mirror.clone(),
                        transfer: None,
                    });
            } else if stage != "download"
                && let Some(info) = self.status.lock().unwrap().installation.as_mut()
            {
                info.transfer = None;
            }
            self.update_phase(RuntimePhase::Downloading, safe_mode, None);
            progress(stage, percent, message);
        };
        let transfer = |data| {
            if let Some(info) = self.status.lock().unwrap().installation.as_mut() {
                info.transfer = Some(data);
            }
        };
        if crate::toolchain::available() {
            progress("tools", 0, "checking Node.js, npm and pnpm");
            // Optional tool provisioning cannot prevent an offline standalone launch.
            if let Err(err) =
                crate::tools::ensure_with_progress(&self.dsh_home, &report, &transfer).await
            {
                if !cfg!(target_os = "android")
                    && crate::install::detect_dsh(&self.dsh_home).is_none()
                {
                    self.record_error(tool_failure(&err));
                    return Err(err);
                }
                self.status.lock().unwrap().installation = None;
                progress("tools", 0, "trying DSH directly");
            }
        }
        crate::install::ensure_with_transfer(&self.dsh_home, report, &transfer).await
    }

    pub fn stop(&self) -> Result<()> {
        #[cfg(target_os = "ios")]
        if self.status.lock().unwrap().dsh_url.is_some() {
            ios::stop()?;
        }
        #[cfg(windows)]
        self.job.lock().unwrap().take();
        let owned_child = self.child.lock().unwrap().take();
        if let Some(mut child) = owned_child {
            stop_child(&mut child);
            if let Some(secret_path) = self.shared_secret_path.lock().unwrap().take() {
                let _ = fs::remove_file(secret_path);
            }
        } else {
            self.shared_secret_path.lock().unwrap().take();
        }
        *self.attached_pid.lock().unwrap() = None;
        *self.launch_token.lock().unwrap() = None;
        self.runtime_lease.lock().unwrap().take();
        *self.bundled_skill_dir.lock().unwrap() = None;
        let saved_path = self.record_path.lock().unwrap().take();
        if let Some(_lock) = self.lock_file.lock().unwrap().take() {
            let path = saved_path
                .unwrap_or_else(|| runtime_record_path_for(&self.dsh_home, self.client.as_deref()));
            let _ = fs::remove_file(path);
        }
        *self.progress.lock().unwrap() = None;
        let mut st = self.status.lock().unwrap();
        st.phase = RuntimePhase::Stopped;
        st.engine_mismatch = None;
        st.installation = None;
        st.last_error = None;
        st.dsh_url = None;
        st.dsh_pid = None;
        st.connected = false;
        Ok(())
    }

    fn open_lock(&self, name: &str) -> Result<Option<File>> {
        let lock_dir = self.dsh_home.join("dsh-nsh");
        fs::create_dir_all(&lock_dir)?;
        let path = lock_dir.join(name);
        let file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .truncate(false)
            .open(&path)?;
        // Only contention can be resolved by choosing a different slot. A
        // broken directory or device must release the launch worker for retry.
        match file.try_lock_exclusive() {
            Ok(()) => Ok(Some(file)),
            Err(e) if e.raw_os_error() == fs2::lock_contended_error().raw_os_error() => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    fn acquire_runtime_lock(&self, profile: &str) -> Result<Option<File>> {
        let name = match self.client.as_deref() {
            Some(tag) => format!("runtime-{profile}.{tag}.lock"),
            None => format!("runtime-{profile}.lock"),
        };
        self.open_lock(&name)
    }

    fn acquire_slot(&self, profile: &str) -> Result<(File, PathBuf)> {
        if let Some(lock) = self.acquire_runtime_lock(profile)? {
            return Ok((
                lock,
                runtime_record_path_for(&self.dsh_home, self.client.as_deref()),
            ));
        }
        let pid = std::process::id();
        let (pid_lock, pid_rec) = match self.client.as_deref() {
            Some(tag) => (
                format!("runtime-{profile}.{tag}-{pid}.lock"),
                format!("runtime.{tag}.{pid}.json"),
            ),
            None => (
                format!("runtime-{profile}.{pid}.lock"),
                format!("runtime.{pid}.json"),
            ),
        };
        if let Some(lock) = self.open_lock(&pid_lock)? {
            let rec = self.dsh_home.join("dsh-nsh").join(pid_rec);
            return Ok((lock, rec));
        }
        for _ in 0..64 {
            let seq = SLOT_SEQ.fetch_add(1, Ordering::Relaxed);
            let (lock_name, rec_name) = match self.client.as_deref() {
                Some(tag) => (
                    format!("runtime-{profile}.{tag}-{pid}-{seq}.lock"),
                    format!("runtime.{tag}.{pid}-{seq}.json"),
                ),
                None => (
                    format!("runtime-{profile}.{pid}-{seq}.lock"),
                    format!("runtime.{pid}-{seq}.json"),
                ),
            };
            if let Some(lock) = self.open_lock(&lock_name)? {
                let rec = self.dsh_home.join("dsh-nsh").join(rec_name);
                return Ok((lock, rec));
            }
        }
        bail!("No free DSH runtime slot. Close unused instances and retry.")
    }

    fn update_phase(&self, phase: RuntimePhase, safe_mode: bool, err: Option<String>) {
        let mut st = self.status.lock().unwrap();
        let changed = st.phase != phase;
        st.phase = phase;
        st.safe_mode = safe_mode;
        st.last_error = err;
        if changed {
            let event = crate::diagnostics::Event::Runtime(st.phase.clone());
            drop(st);
            self.logs.record(event);
        }
    }

    fn record_error(&self, msg: &str) {
        let mut st = self.status.lock().unwrap();
        st.phase = RuntimePhase::Error;
        st.last_error = Some(msg.to_owned());
    }
}

// Only expose a stable classification. I/O diagnostics can include home
// directories, URLs or configuration values.
fn tool_failure(error: &anyhow::Error) -> &'static str {
    if let Some(io) = error.downcast_ref::<std::io::Error>() {
        return match io.kind() {
            std::io::ErrorKind::StorageFull => "Runtime install failed (ENOSPC)",
            std::io::ErrorKind::PermissionDenied => "Runtime install failed (EACCES)",
            _ => "Runtime install failed (IO)",
        };
    }
    if error
        .chain()
        .any(|cause| cause.to_string().contains("SHA-"))
    {
        return "Runtime install failed (EINTEGRITY)";
    }
    if error.to_string().starts_with("Could not download") {
        return "Runtime download failed.";
    }
    "Runtime install failed."
}

impl Drop for RuntimeSupervisor {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

fn configure_overlays(
    cmd: &mut std::process::Command,
    home: &Path,
    profile: &str,
    safe_mode: bool,
) -> Result<bool> {
    browser_agent::configure(cmd, home, profile, safe_mode)?;
    let config = inject::registry::configure_host(cmd, home, profile, safe_mode)?;
    oauth::configure(cmd, home, profile, safe_mode)?;
    inject::runtime::configure(cmd, home, profile, safe_mode);
    Ok(config.ssh_password_hosts)
}

// Waiting for the login URL is cancellable. A child becomes the supervisor's
// responsibility only after its credentials and ownership records are ready.
#[cfg(not(target_os = "ios"))]
struct PendingChild(Option<Child>);

#[cfg(not(target_os = "ios"))]
impl Drop for PendingChild {
    fn drop(&mut self) {
        if let Some(child) = &mut self.0 {
            stop_child(child);
        }
    }
}

fn stop_child(child: &mut Child) {
    // PRoot handles SIGQUIT by terminating its tracees. Give it time to reap
    // Node and workers before falling back to a forced stop.
    #[cfg(target_os = "android")]
    if matches!(child.try_wait(), Ok(None))
        && unsafe { libc::kill(child.id() as libc::pid_t, libc::SIGQUIT) } == 0
    {
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            if !matches!(child.try_wait(), Ok(None)) {
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(any(test, target_os = "ios"))]
fn configure_ios(
    cmd: &mut std::process::Command,
    home: &Path,
    profile: &str,
    safe_mode: bool,
) -> Result<()> {
    // The embedded host owns Node options, the profile and the sandbox.
    // Forward the same launch overlays without constructing a child process.
    configure_overlays(cmd, home, profile, safe_mode)?;
    api_only::configure(cmd, home, profile)
}

pub(crate) fn profile_manifest(profile: &str, bundles: &[&str]) -> Result<Vec<u8>> {
    Ok(serde_json::to_vec_pretty(&serde_json::json!({
        "name": format!("dsh-profile-{profile}"),
        "private": true,
        "dsh": { "profile": { "bundles": bundles } }
    }))?)
}

pub fn ensure_nsh_profile_dir(dsh_home: &Path, profile: &str, safe_mode: bool) -> Result<PathBuf> {
    let dir = dsh_home.join("profiles").join(profile);
    fs::create_dir_all(&dir)?;

    let pkg_path = dir.join("package.json");
    if safe_mode || !pkg_path.exists() {
        let bundles = if safe_mode {
            &["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"][..]
        } else {
            OFFICIAL_NSH_BUNDLES
        };
        crate::store::write_atomic(&pkg_path, &profile_manifest(profile, bundles)?, false)?;
    }

    let patch_path = dir.join("cordis.patch.yml");
    if safe_mode || !patch_path.exists() {
        crate::store::write_atomic(&patch_path, b"[]\n", false)?;
    }

    Ok(dir)
}

enum LaunchEvent {
    Progress(&'static str, &'static str),
    Login(String, String),
}

fn launch_wait_failure(disconnected: bool, elapsed: Duration, idle: Duration) -> Option<String> {
    if disconnected {
        return Some("dsh closed stdout before providing a local launch URL".into());
    }
    // Only a change to the loader's pending tasks buys more time, up to three minutes.
    if idle < Duration::from_secs(90) && elapsed < Duration::from_secs(180) {
        return None;
    }
    Some(format!(
        "dsh timed out after {}s waiting for a local launch URL",
        elapsed.as_secs()
    ))
}

const API_STARTUP_FAILED: &str = "DSH API startup failed";

fn launch_hint(rx: &mpsc::Receiver<&'static str>, wait: Duration) -> Option<&'static str> {
    let hint = rx.recv_timeout(wait).ok()?;
    // DSH audits the loader just after the API entry reports a missing login URL.
    // Give its specific, sanitized diagnostic a chance to arrive before killing the child.
    if hint == API_STARTUP_FAILED {
        return Some(rx.recv_timeout(Duration::from_millis(500)).unwrap_or(hint));
    }
    Some(hint)
}

fn read_launch_hint(stderr: impl Read, tx: mpsc::Sender<&'static str>) {
    let mut reader = BufReader::new(stderr);
    // Watch for known fatal diagnostics while the process is still alive. Never
    // propagate arbitrary plugin output, paths or credentials to the client.
    let mut reported_api_failure = false;
    for bytes in reader
        .by_ref()
        .take(1024 * 1024)
        .split(b'\n')
        .map_while(Result::ok)
    {
        let line = String::from_utf8_lossy(&bytes);
        if line.trim() == "nsh-api-entry: startup failed" && !reported_api_failure {
            let _ = tx.send(API_STARTUP_FAILED);
            reported_api_failure = true;
            continue;
        }
        let message = if line.contains("unknown option") && line.contains("--no-open") {
            "DSH CLI rejected --no-open"
        } else if line.contains(".credentials.yaml.lock")
            && line.contains("timed out waiting for the writer lock")
        {
            credential_lock::BUSY
        } else {
            continue;
        };
        let _ = tx.send(message);
        break;
    }
    drop(tx);
    let _ = std::io::copy(&mut reader, &mut std::io::sink());
}

fn launch_progress(line: &str) -> Option<(&'static str, &'static str)> {
    match line.trim_end().strip_prefix("nsh-api-progress: ")? {
        "plugins" => Some(("plugins", "loading DSH plugins")),
        "workspace" => Some(("workspace", "opening DSH workspace")),
        "sessions" => Some(("sessions", "restoring DSH sessions")),
        _ => None,
    }
}

fn read_login(stdout: impl Read, tx: tokio::sync::mpsc::UnboundedSender<LaunchEvent>) {
    let mut reader = BufReader::new(stdout);
    // A plugin may print diagnostics in the Windows system encoding. Skip
    // that line, but never decode a malformed credential with substitutions.
    for bytes in reader.by_ref().split(b'\n').map_while(Result::ok) {
        let Ok(line) = std::str::from_utf8(&bytes) else {
            continue;
        };
        if let Some((stage, message)) = launch_progress(line) {
            let _ = tx.send(LaunchEvent::Progress(stage, message));
        } else if let Some((url, token)) = line
            .strip_prefix("nsh-api-entry: ")
            .and_then(parse_login_line)
        {
            let _ = tx.send(LaunchEvent::Login(url, token));
            break;
        }
    }
    drop(tx);
    let _ = std::io::copy(&mut reader, &mut std::io::sink());
}

pub fn parse_login_line(line: &str) -> Option<(String, String)> {
    let start = line.find("http://").or_else(|| line.find("https://"))?;
    let raw = line[start..].split_whitespace().next()?;
    let trimmed = raw.trim_end_matches(|c: char| matches!(c, ')' | ']' | ',' | ';'));
    let parsed = Url::parse(trimmed).ok()?;
    if !is_loopback_url(&parsed) || !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    let token = parsed
        .query_pairs()
        .find(|(k, _)| k == "token")
        .map(|(_, v)| v.into_owned())?;
    if token.trim().is_empty() {
        return None;
    }
    let mut base = parsed.clone();
    base.set_query(None);
    base.set_fragment(None);
    let base_str = base.as_str().trim_end_matches('/').to_owned();
    Some((base_str, token))
}

pub fn is_loopback_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "ws" | "wss")
        && matches!(
            url.host_str(),
            Some("127.0.0.1") | Some("localhost") | Some("[::1]") | Some("::1")
        )
}

pub fn shared_endpoint_path(dsh_home: &Path, profile: &str) -> PathBuf {
    dsh_home
        .join("dsh-nsh")
        .join(format!("runtime-shared-{profile}.secret.json"))
}

pub fn runtime_record_path_for(dsh_home: &Path, client: Option<&str>) -> PathBuf {
    let name = match client {
        Some(tag) if !tag.is_empty() => format!("runtime.{tag}.json"),
        _ => "runtime.json".to_owned(),
    };
    dsh_home.join("dsh-nsh").join(name)
}

pub fn runtime_record_path(dsh_home: &Path) -> PathBuf {
    runtime_record_path_for(dsh_home, None)
}

pub fn write_runtime_record(dsh_home: &Path, record: &RuntimeRecord) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(record)?;
    crate::store::write_atomic(&runtime_record_path(dsh_home), &bytes, false)
}

pub fn read_runtime_record(dsh_home: &Path) -> Option<RuntimeRecord> {
    let raw = fs::read_to_string(runtime_record_path(dsh_home)).ok()?;
    let record: RuntimeRecord = serde_json::from_str(&raw).ok()?;
    if !is_pid_alive(record.pid) {
        return None;
    }
    Some(record)
}

pub fn is_pid_alive(pid: u32) -> bool {
    let Ok(mut sys) = System::new() else {
        return false;
    };
    sys.refresh_processes(
        sysinfo::ProcessesToUpdate::Some(&[Pid::from_u32(pid)]),
        true,
    );
    sys.process(Pid::from_u32(pid)).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn accepts_only_loopback_login_urls() {
        let parsed =
            parse_login_line("dsh web: http://127.0.0.1:4123/?token=secret_tok_123").unwrap();
        assert_eq!(parsed.0, "http://127.0.0.1:4123");
        assert_eq!(parsed.1, "secret_tok_123");

        assert!(parse_login_line("dsh web: http://0.0.0.0:4123/?token=bad").is_none());
        assert!(parse_login_line("dsh web: https://evil.example/?token=bad").is_none());
        assert!(parse_login_line("dsh web: http://127.0.0.1:4123/").is_none());
        assert!(parse_login_line("http://name:secret@127.0.0.1:4123/?token=bad").is_none());
    }

    #[test]
    fn slow_launch_is_distinct_from_closed_output() {
        let seconds = Duration::from_secs;
        assert!(launch_wait_failure(false, seconds(179), seconds(89)).is_none());
        assert!(launch_wait_failure(false, seconds(180), seconds(0)).is_some());
        assert!(
            launch_wait_failure(false, seconds(121), seconds(90))
                .unwrap()
                .contains("timed out")
        );
        assert!(
            launch_wait_failure(true, Duration::ZERO, Duration::ZERO)
                .unwrap()
                .contains("closed stdout")
        );
    }

    #[test]
    fn only_known_progress_can_extend_launch() {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        read_login(&b"nsh-api-progress: secret\nnsh-api-progress: workspace\r\nnsh-api-progress: sessions\nnsh-api-progress: plugins\n"[..], tx);
        for expected in ["workspace", "sessions", "plugins"] {
            assert!(
                matches!(rx.blocking_recv(), Some(LaunchEvent::Progress(stage, _)) if stage == expected)
            );
        }
        assert!(rx.blocking_recv().is_none());
    }

    #[test]
    fn invalid_diagnostic_does_not_hide_a_later_login_line() {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        read_login(&b"plugin \xff\xfe\r\ndsh web: http://127.0.0.1:3123/?token=web\nnsh-api-entry: http://127.0.0.1:3123/?token=bad\xff\nnsh-api-entry: http://127.0.0.1:4123/?token=valid\r\n"[..], tx);
        let LaunchEvent::Login(url, token) = rx.blocking_recv().unwrap() else {
            panic!()
        };
        assert_eq!(url, "http://127.0.0.1:4123");
        assert_eq!(token, "valid");
    }

    #[test]
    fn login_output_and_token_stay_out_of_status_on_failure() {
        let dir = tempdir().unwrap();
        let runtime = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".to_owned(), 0);
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        read_login(
            &b"debug-secret\nnsh-api-entry: http://127.0.0.1:4123/?token=private#secret\n"[..],
            tx,
        );
        let LaunchEvent::Login(url, token) = rx.blocking_recv().unwrap() else {
            panic!()
        };
        assert_eq!(token, "private");
        assert_eq!(url, "http://127.0.0.1:4123");
        *runtime.launch_token.lock().unwrap() = Some(token);
        runtime.status.lock().unwrap().dsh_url = Some(url);
        runtime.update_phase(RuntimePhase::Ready, false, None);
        runtime.record_startup_failure();
        let status = runtime.status();
        assert_eq!(status.phase, RuntimePhase::Error);
        assert!(!status.connected);
        let json = serde_json::to_string(&status).unwrap();
        assert!(!json.contains("private"));
        assert!(!json.contains("secret"));
        assert!(!json.contains("token="));
    }

    #[test]
    fn runtime_slot_directory_failure_is_retryable_not_contention() {
        let dir = tempdir().unwrap();
        let runtime = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".to_owned(), 0);
        let blocked = dir.path().join("dsh-nsh");
        fs::write(&blocked, b"not a directory").unwrap();
        assert!(runtime.acquire_slot("nsh").is_err());
        fs::remove_file(&blocked).unwrap();
        assert!(runtime.acquire_slot("nsh").is_ok());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn handshake_crash_releases_the_slot_and_keeps_the_exit_code() -> Result<()> {
        let dir = tempdir()?;
        let runtime = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".into(), 0);
        let (lock, record) = runtime.acquire_slot("nsh")?;
        let secret = shared_endpoint_path(dir.path(), "nsh");
        fs::write(&record, b"runtime")?;
        fs::write(&secret, b"private")?;
        *runtime.lock_file.lock().unwrap() = Some(lock);
        *runtime.record_path.lock().unwrap() = Some(record.clone());
        *runtime.shared_secret_path.lock().unwrap() = Some(secret.clone());
        *runtime.launch_token.lock().unwrap() = Some("private".into());
        let child = crate::install::background_command("cmd")
            .args(["/d", "/c", "exit /b -1073741819"])
            .spawn()?;
        let pid = child.id();
        *runtime.child.lock().unwrap() = Some(child);
        runtime.update_phase(RuntimePhase::Ready, false, None);

        let error = runtime
            .check_handshake::<()>(pid, Err(anyhow!("private")))
            .await
            .unwrap_err();
        assert!(
            error
                .downcast_ref::<StartupExit>()
                .unwrap()
                .is_access_violation()
        );
        runtime.record_startup_failure(); // The native worker also reports failure.
        let status = runtime.status();
        assert_eq!(status.phase, RuntimePhase::Error);
        assert!(!status.connected);
        assert!(status.last_error.unwrap().contains("0xC0000005"));
        assert!(runtime.launch_token().is_none());
        assert!(!record.exists() && !secret.exists());
        assert!(runtime.acquire_runtime_lock("nsh")?.is_some());
        Ok(())
    }

    #[test]
    fn unsuccessful_launch_releases_lock_and_preserves_another_runtime_record() {
        let dir = tempdir().unwrap();
        let runtime = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".to_owned(), 0);
        let attempt = runtime.acquire_runtime_lock("nsh").unwrap().unwrap();
        assert!(runtime.acquire_runtime_lock("nsh").unwrap().is_none());
        drop(attempt);
        let _retry = runtime.acquire_runtime_lock("nsh").unwrap().unwrap();
        let record = runtime_record_path(dir.path());
        fs::write(&record, b"another runtime").unwrap();
        runtime.stop().unwrap();
        assert_eq!(fs::read(&record).unwrap(), b"another runtime");
    }

    #[test]
    fn runtime_record_has_no_login_or_key_fields() {
        let rec = RuntimeRecord {
            pid: std::process::id(),
            profile: "nsh".to_owned(),
            host_url: "http://127.0.0.1:4123".to_owned(),
            safe_mode: false,
            started_at: 1,
        };
        let json = serde_json::to_string(&rec).unwrap();
        assert!(!json.contains("token"));
        assert!(!json.contains("cookie"));
        assert!(!json.contains("secret"));
    }

    #[test]
    fn tui_client_uses_separate_runtime_file_and_lock() {
        let dir = tempdir().unwrap();
        let desktop = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".to_owned(), 0);
        let tui1 = RuntimeSupervisor::new_for_client(
            dir.path().to_owned(),
            "nsh".to_owned(),
            0,
            Some("tui".to_owned()),
        );
        let tui2 = RuntimeSupervisor::new_for_client(
            dir.path().to_owned(),
            "nsh".to_owned(),
            0,
            Some("tui".to_owned()),
        );

        let (desktop_lock, desktop_rec) = desktop.acquire_slot("nsh").unwrap();
        assert_eq!(desktop_rec.file_name().unwrap(), "runtime.json");
        fs::write(&desktop_rec, b"desktop").unwrap();

        let (tui1_lock, tui1_rec) = tui1.acquire_slot("nsh").unwrap();
        assert_eq!(tui1_rec.file_name().unwrap(), "runtime.tui.json");
        fs::write(&tui1_rec, b"tui1").unwrap();

        let (_tui2_lock, tui2_rec) = tui2.acquire_slot("nsh").unwrap();
        let expected_pid_name = format!("runtime.tui.{}.json", std::process::id());
        assert_eq!(tui2_rec.file_name().unwrap(), expected_pid_name.as_str());

        *tui1.lock_file.lock().unwrap() = Some(tui1_lock);
        *tui1.record_path.lock().unwrap() = Some(tui1_rec.clone());
        tui1.stop().unwrap();
        assert!(!tui1_rec.exists());
        assert_eq!(fs::read(&desktop_rec).unwrap(), b"desktop");

        drop(desktop_lock);
    }

    #[test]
    fn initializes_profile_idempotently_and_preserves_user_patch() {
        let dir = tempdir().unwrap();
        let profile_dir = ensure_nsh_profile_dir(dir.path(), "nsh", false).unwrap();
        let patch = profile_dir.join("cordis.patch.yml");
        fs::write(&patch, "- custom: true\n").unwrap();

        ensure_nsh_profile_dir(dir.path(), "nsh", false).unwrap();
        assert_eq!(fs::read_to_string(&patch).unwrap(), "- custom: true\n");

        let pkg: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(profile_dir.join("package.json")).unwrap())
                .unwrap();
        let bundles = pkg["dsh"]["profile"]["bundles"].as_array().unwrap();
        assert!(bundles.iter().any(|b| b == "@deepseek-ai/dsh-timeline"));
        assert_eq!(
            pkg["dsh"]["profile"]["bundles"],
            serde_json::json!(OFFICIAL_NSH_BUNDLES)
        );
    }

    #[test]
    fn acquire_slot_never_fails_across_multiple_same_process_supervisors() {
        let dir = tempdir().unwrap();
        let a = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".to_owned(), 0);
        let b = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".to_owned(), 0);
        let c = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".to_owned(), 0);
        let (la, ra) = a.acquire_slot("nsh").unwrap();
        let (lb, rb) = b.acquire_slot("nsh").unwrap();
        let (lc, rc) = c.acquire_slot("nsh").unwrap();
        assert_ne!(ra, rb);
        assert_ne!(rb, rc);
        assert_ne!(ra, rc);
        drop((la, lb, lc));
    }

    #[tokio::test]
    async fn attaches_to_live_shared_endpoint_and_stop_preserves_secret() {
        use axum::{
            Router,
            http::{HeaderMap, StatusCode, header},
            response::IntoResponse,
            routing::get,
        };

        let app = Router::new().route(
            "/",
            get(|| async {
                let mut headers = HeaderMap::new();
                headers.insert(
                    header::SET_COOKIE,
                    "dsh-auth-test=ok; Path=/".parse().unwrap(),
                );
                headers.insert(header::LOCATION, "/".parse().unwrap());
                (StatusCode::FOUND, headers).into_response()
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let srv = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let dir = tempdir().unwrap();
        let secret_path = shared_endpoint_path(dir.path(), "nsh");
        let ep = SharedRuntimeEndpoint {
            pid: std::process::id(),
            profile: "nsh".to_owned(),
            host_url: format!("http://{addr}"),
            launch_token: "tok-shared-123".to_owned(),
            safe_mode: false,
            api_only: true,
            ssh_password_hosts: true,
            workspace_api_version: WORKSPACE_API_VERSION,
            dsh_bin: crate::install::explicit_dsh()
                .unwrap_or_else(|| PathBuf::from("dsh"))
                .to_string_lossy()
                .into_owned(),
            dsh_version: Some(crate::install::DSH_VERSION.to_owned()),
            bundled_skill_dir: Some(dir.path().join("bundled-skills")),
            started_at: 1,
        };
        let runtime = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".to_owned(), 0);
        runtime.ensure_profile_initialized(false).unwrap();
        for field in ["apiOnly", "sshPasswordHosts", "workspaceApiVersion"] {
            let mut legacy = serde_json::to_value(&ep).unwrap();
            legacy.as_object_mut().unwrap().remove(field);
            crate::store::write_atomic(&secret_path, &serde_json::to_vec(&legacy).unwrap(), true)
                .unwrap();
            assert!(runtime.try_attach_shared("nsh", false).await.is_none());
        }
        assert!(runtime.status().dsh_pid.is_none());
        crate::store::write_atomic(&secret_path, &serde_json::to_vec(&ep).unwrap(), true).unwrap();
        if crate::install::explicit_dsh().is_none() {
            let mut stale = ep.clone();
            stale.dsh_version = Some("9.9.9".into());
            crate::store::write_atomic(&secret_path, &serde_json::to_vec(&stale).unwrap(), true)
                .unwrap();
            assert!(runtime.try_attach_shared("nsh", false).await.is_none());
            crate::store::write_atomic(&secret_path, &serde_json::to_vec(&ep).unwrap(), true)
                .unwrap();
        }
        let attached = runtime.try_attach_shared("nsh", false).await.unwrap();
        assert_eq!(attached.base_url, format!("http://{addr}"));
        assert_eq!(attached.launch_token, "tok-shared-123");
        assert_eq!(attached.binary.source, "shared");
        assert_eq!(runtime.bundled_skill_dir(), ep.bundled_skill_dir);
        assert_eq!(runtime.status().dsh_pid, Some(std::process::id()));

        runtime.stop().unwrap();
        assert!(runtime.bundled_skill_dir().is_none());
        assert!(secret_path.exists());
        srv.abort();
    }
}

mod browser_agent;
mod credential_lock;
mod oauth;

use crate::inject;
use crate::install::{build_dsh_command, ensure_dsh_installed};
use crate::types::{DshBinaryInfo, RuntimePhase, RuntimeStatus};
use anyhow::{Context, Result, anyhow, bail};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, ExitStatus, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, mpsc};
use std::time::{Duration, Instant};
use tokio::time::timeout;
use sysinfo::{Pid, System};
use url::Url;

// A native host can exit without dropping JS-owned Rust objects. The kernel
// still closes its private handle, including during a failed launch.
#[cfg(windows)]
pub(crate) fn own_process_tree(child: &Child) -> std::io::Result<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::*;
    // SAFETY: no name or security descriptor; the non-inheritable handle is
    // transferred to OwnedHandle once. Both handles stay live through assignment.
    unsafe {
        let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if handle.is_null() {return Err(std::io::Error::last_os_error());}
        let job = OwnedHandle::from_raw_handle(handle);
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(handle, JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&info).cast(), std::mem::size_of_val(&info) as u32) == 0
            || AssignProcessToJobObject(handle, child.as_raw_handle()) == 0 {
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SharedRuntimeEndpoint {
    pid: u32,
    profile: String,
    host_url: String,
    launch_token: String,
    safe_mode: bool,
    dsh_bin: String,
    dsh_version: Option<String>,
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
    dsh_home: PathBuf,
    profile: String,
    client: Option<String>,
    start_gate: tokio::sync::Mutex<()>,
    progress: Mutex<Option<RuntimeProgress>>,
    child: Mutex<Option<Child>>,
    attached_pid: Mutex<Option<u32>>,
    #[cfg(windows)]
    job: Mutex<Option<std::os::windows::io::OwnedHandle>>,
    lock_file: Mutex<Option<File>>,
    record_path: Mutex<Option<PathBuf>>,
    shared_secret_path: Mutex<Option<PathBuf>>,
    launch_token: Mutex<Option<String>>,
    status: Mutex<RuntimeStatus>,
}

fn sanitize_client_tag(client: Option<String>) -> Option<String> {
    let raw = client?;
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() || trimmed == "app" {
        return None;
    }
    if trimmed.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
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
            dsh_home,
            profile: profile.clone(),
            client: sanitize_client_tag(client),
            start_gate: tokio::sync::Mutex::new(()),
            progress: Mutex::new(None),
            child: Mutex::new(None),
            attached_pid: Mutex::new(None),
            #[cfg(windows)]
            job: Mutex::new(None),
            lock_file: Mutex::new(None),
            record_path: Mutex::new(None),
            shared_secret_path: Mutex::new(None),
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

    pub fn status(&self) -> RuntimeStatus {
        // Never wait behind stop(), which may be reaping the child on a worker thread.
        if let Ok(mut guard) = self.child.try_lock()
            && let Some(child) = guard.as_mut()
            && let Ok(Some(exit)) = child.try_wait()
        {
            let mut st = self.status.lock().unwrap();
            if st.connected {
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
        st.connected = connected;
        if connected {
            st.phase = if st.safe_mode { RuntimePhase::SafeMode } else { RuntimePhase::Ready };
            st.last_error = None;
            st.engine_mismatch = None;
            *self.progress.lock().unwrap() = None;
        }
    }

    pub fn startup_progress(&self) -> Option<RuntimeProgress> {
        self.progress.lock().unwrap().clone()
    }

    // Windows can close the socket before the process handle signals exit.
    // Only wait on failure, and only for the child that supplied this URL.
    pub(crate) async fn check_handshake<T>(&self, pid: u32, result: Result<T>) -> Result<T> {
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
                RuntimePhase::Detecting => "Could not locate or prepare the DSH runtime.",
                RuntimePhase::Downloading => "Could not install DSH. Check the network and retry.",
                RuntimePhase::Starting => "Could not launch DSH. Check the executable and profile.",
                RuntimePhase::Ready | RuntimePhase::SafeMode => "Could not connect to the local DSH runtime.",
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
        let result = self.launch(safe_mode, |stage, percent, message| {
            *self.progress.lock().unwrap() = Some(RuntimeProgress {
                stage: stage.to_owned(),
                percent,
                message: message.to_owned(),
            });
            on_progress(stage, percent, message);
        }).await;
        if let Err(ref err) = result {
            eprintln!("[dsh-nsh] local runtime startup failed: {err:#}");
            if let Some(mismatch) = err.downcast_ref::<crate::types::EngineMismatch>() {
                let mut st = self.status.lock().unwrap();
                st.phase = RuntimePhase::Error;
                st.engine_mismatch = Some(mismatch.clone());
                st.last_error = Some(mismatch.to_string());
            }
            self.record_startup_failure();
        }
        result
    }

    async fn try_attach_shared(&self, active_profile: &str, safe_mode: bool) -> Option<LaunchedDsh> {
        let path = shared_endpoint_path(&self.dsh_home, active_profile);
        let raw = fs::read_to_string(&path).ok()?;
        let ep: SharedRuntimeEndpoint = serde_json::from_str(&raw).ok()?;
        if ep.profile != active_profile || ep.safe_mode != safe_mode {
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
                if st.safe_mode == safe_mode && st.phase != RuntimePhase::Error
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
            if let Some(pid) = attached && is_pid_alive(pid) {
                let st = self.status.lock().unwrap().clone();
                if st.safe_mode == safe_mode && st.phase != RuntimePhase::Error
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
            on_progress("connect", 99, "attached to shared DSH runtime");
            return Ok(shared);
        }

        if crate::toolchain::available() {
            on_progress("tools", 4, "checking Node.js, npm and pnpm");
            // A missing optional package manager must not break an offline standalone DSH.
            if let Err(error) = crate::tools::ensure(&self.dsh_home).await {
                on_progress("tools", 5, &format!("tool provisioning failed: {error}; trying DSH directly"));
            }
        }
        let binary = ensure_dsh_installed(&self.dsh_home, |stage, pct, msg| {
            if stage != "detect" {
                self.update_phase(RuntimePhase::Downloading, safe_mode, None);
            }
            on_progress(stage, pct.min(90), msg);
        })
        .await?;

        if !runtime_accepts_workspace_v3(binary.version.as_deref()) {
            if let Err(err) = downgrade_workspace_storage_v3(&self.dsh_home) {
                eprintln!("[dsh-nsh] workspace storage compatibility check failed: {err:#}");
            }
        }

        self.update_phase(RuntimePhase::Starting, safe_mode, None);
        on_progress("start", 95, "starting local DSH runtime");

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
            if let Some(version) = binary.version.as_deref() {
                crate::plugin_guard::disable_incompatible(&profile, version).await?;
            }
        }

        self.prepare_credential_lock().await.inspect_err(|error| self.record_error(error))
            .map_err(|message| anyhow!(message))?;
        let bin_path = PathBuf::from(&binary.path);
        let mut cmd = build_dsh_command(&bin_path, &self.dsh_home);
        crate::tools::configure(&self.dsh_home, &mut cmd)?;
        cmd.env_remove("DSH_PROFILE_DIR").env_remove("DSH_PROFILE")
            .env_remove("DSH_WEB_URL").env_remove("DSH_SESSION_ID")
            .env("DSH_HOME", &self.dsh_home)
            .args(["--profile", &active_profile]);
        browser_agent::configure(&mut cmd, &self.dsh_home, &active_profile, safe_mode)?;
        inject::registry::configure_host(&mut cmd, &self.dsh_home, &active_profile, safe_mode)?;
        oauth::configure(&mut cmd, &self.dsh_home, &active_profile, safe_mode)?;
        inject::runtime::configure(
            &mut cmd,
            &self.dsh_home,
            &active_profile,
            safe_mode,
            binary.version.as_deref(),
        );
        cmd.args(["--no-open", "--host", "127.0.0.1", "--port", "0"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .with_context(|| format!("failed to spawn dsh at {}", binary.path))?;
        #[cfg(windows)]
        let job = own_process_tree(&child).inspect_err(|_| {
            let _ = child.kill();
            let _ = child.wait();
        }).context("cannot supervise the DSH child process")?;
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
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || read_login(stdout, tx));
        let (hint_tx, hint_rx) = mpsc::channel();
        std::thread::spawn(move || read_launch_hint(stderr, hint_tx));
        let hint = || hint_rx.recv_timeout(Duration::from_millis(150)).ok();

        let launch_started = Instant::now();
        let (base_url, launch_token) = loop {
            let receive_error = match rx.recv_timeout(Duration::from_millis(120)) {
                Ok(found) => break found,
                Err(err) => err,
            };
            if let Some(exit) = child.try_wait()? {
                let error = match hint() {
                    Some(message) => anyhow!(message),
                    None => anyhow!(StartupExit(exit)),
                };
                self.record_error(&error.to_string());
                return Err(error);
            }
            let failure = hint_rx.try_recv().ok().map(String::from)
                .or_else(|| launch_wait_failure(receive_error, launch_started.elapsed()));
            if let Some(reason) = failure {
                let _ = child.kill();
                let _ = child.wait();
                let msg = hint().map(String::from).unwrap_or(reason);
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

        if is_shared_owner {
            let secret_path = shared_endpoint_path(&self.dsh_home, &active_profile);
            let endpoint = SharedRuntimeEndpoint {
                pid,
                profile: active_profile.clone(),
                host_url: base_url.clone(),
                launch_token: launch_token.clone(),
                safe_mode,
                dsh_bin: binary.path.clone(),
                dsh_version: binary.version.clone(),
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
        *self.record_path.lock().unwrap() = Some(rec_path);
        #[cfg(windows)]
        { *self.job.lock().unwrap() = Some(job); }
        *self.child.lock().unwrap() = Some(child);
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

        on_progress("connect", 99, "connecting to local DSH runtime");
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

    pub fn stop(&self) -> Result<()> {
        #[cfg(windows)]
        self.job.lock().unwrap().take();
        let owned_child = self.child.lock().unwrap().take();
        if let Some(mut child) = owned_child {
            let _ = child.kill();
            let _ = child.wait();
            if let Some(secret_path) = self.shared_secret_path.lock().unwrap().take() {
                let _ = fs::remove_file(secret_path);
            }
        } else {
            self.shared_secret_path.lock().unwrap().take();
        }
        *self.attached_pid.lock().unwrap() = None;
        *self.launch_token.lock().unwrap() = None;
        let saved_path = self.record_path.lock().unwrap().take();
        if let Some(_lock) = self.lock_file.lock().unwrap().take() {
            let path = saved_path.unwrap_or_else(|| {
                runtime_record_path_for(&self.dsh_home, self.client.as_deref())
            });
            let _ = fs::remove_file(path);
        }
        *self.progress.lock().unwrap() = None;
        let mut st = self.status.lock().unwrap();
        st.phase = RuntimePhase::Stopped;
        st.engine_mismatch = None;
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
        st.phase = phase;
        st.safe_mode = safe_mode;
        st.last_error = err;
    }

    fn record_error(&self, msg: &str) {
        let mut st = self.status.lock().unwrap();
        st.phase = RuntimePhase::Error;
        st.last_error = Some(msg.to_owned());
    }
}

impl Drop for RuntimeSupervisor {
    fn drop(&mut self) {
        let _ = self.stop();
    }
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

fn runtime_accepts_workspace_v3(version: Option<&str>) -> bool {
    let Some(raw) = version.map(str::trim) else {
        return false;
    };
    let raw = raw.trim_start_matches('v');
    let mut parts = raw.split('.');
    let (Some(major), Some(minor)) = (parts.next(), parts.next()) else {
        return false;
    };
    let Ok(major) = major.parse::<u64>() else {
        return false;
    };
    let minor_digits: String = minor.chars().take_while(char::is_ascii_digit).collect();
    let Ok(minor) = minor_digits.parse::<u64>() else {
        return false;
    };
    major > 0 || minor >= 4
}

fn string_array(value: Option<&Value>, allow_missing: bool) -> Option<Vec<String>> {
    match value {
        None if allow_missing => Some(Vec::new()),
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| item.as_str().map(str::to_owned))
            .collect(),
        _ => None,
    }
}

fn keys_allowed(map: &serde_json::Map<String, Value>, allowed: &[&str]) -> bool {
    map.keys().all(|key| allowed.contains(&key.as_str()))
}

fn workspace_storage_v2_from_v3(doc: &Value) -> Option<Value> {
    let unit = doc.get("unit")?.as_object()?;
    if unit.get("name")?.as_str()? != "workspace" || unit.get("version")?.as_u64()? != 3 {
        return None;
    }
    let global = doc.get("global")?.as_object()?;
    if !keys_allowed(
        global,
        &[
            "initialized",
            "defaultWorkspaceId",
            "workspaceIds",
            "archivedSessionIds",
            "pinnedSessionIds",
            "pendingMutation",
        ],
    ) {
        return None;
    }
    let initialized = global.get("initialized")?.as_bool()?;
    let default_workspace_id = match global.get("defaultWorkspaceId") {
        Some(value) => Some(value.as_str()?.to_owned()),
        None => None,
    };
    let workspace_ids = string_array(global.get("workspaceIds"), false)?;
    let archived = string_array(global.get("archivedSessionIds"), true)?;
    let pinned = string_array(global.get("pinnedSessionIds"), true)?;
    if let Some(pending) = global.get("pendingMutation") {
        if !pending.is_object() {
            return None;
        }
    }

    let tables = doc.get("tables")?.as_object()?;
    if tables.len() != 2
        || !tables.contains_key("workspaces")
        || !tables.contains_key("environments")
    {
        return None;
    }
    let workspaces = tables.get("workspaces")?.as_object()?;
    let environments = tables.get("environments")?.as_object()?;
    let mut referenced = std::collections::BTreeSet::new();
    let mut converted = serde_json::Map::new();
    for (id, workspace) in workspaces {
        let workspace = workspace.as_object()?;
        if !keys_allowed(
            workspace,
            &[
                "title",
                "defaultEnvironmentId",
                "sessionIds",
                "createdAt",
                "updatedAt",
            ],
        ) {
            return None;
        }
        let title = workspace.get("title")?.as_str()?;
        let env_id = workspace.get("defaultEnvironmentId")?.as_str()?;
        let session_ids = string_array(workspace.get("sessionIds"), false)?;
        let created_at = workspace.get("createdAt")?.as_str()?;
        let updated_at = workspace.get("updatedAt")?.as_str()?;
        if !referenced.insert(env_id.to_owned()) {
            return None;
        }
        let environment = environments.get(env_id)?.as_object()?;
        if !keys_allowed(environment, &["resources", "createdAt", "updatedAt"]) {
            return None;
        }
        let resources = environment.get("resources")?.as_array()?;
        if resources.len() != 1 {
            return None;
        }
        let resource = resources[0].as_object()?;
        if !keys_allowed(resource, &["kind", "path"]) || resource.get("kind")?.as_str()? != "dir" {
            return None;
        }
        let path = resource.get("path")?.as_str()?;
        if path.is_empty() {
            return None;
        }
        converted.insert(
            id.clone(),
            serde_json::json!({
                "path": path,
                "title": title,
                "sessionIds": session_ids,
                "createdAt": created_at,
                "updatedAt": updated_at,
            }),
        );
    }
    if referenced.len() != environments.len()
        || !workspace_ids
            .iter()
            .all(|id| converted.contains_key(id.as_str()))
    {
        return None;
    }

    let mut global_out = serde_json::Map::new();
    global_out.insert("initialized".into(), Value::Bool(initialized));
    if let Some(id) = default_workspace_id {
        global_out.insert("defaultWorkspaceId".into(), Value::String(id));
    }
    global_out.insert(
        "workspaceIds".into(),
        Value::Array(workspace_ids.into_iter().map(Value::String).collect()),
    );
    global_out.insert(
        "archivedSessionIds".into(),
        Value::Array(archived.into_iter().map(Value::String).collect()),
    );
    global_out.insert(
        "pinnedSessionIds".into(),
        Value::Array(pinned.into_iter().map(Value::String).collect()),
    );
    if let Some(pending) = global.get("pendingMutation") {
        global_out.insert("pendingMutation".into(), pending.clone());
    }
    Some(serde_json::json!({
        "unit": { "name": "workspace", "version": 2 },
        "global": Value::Object(global_out),
        "tables": { "workspaces": Value::Object(converted) },
    }))
}

/// DSH 0.4 migrates the shared workspace domain to v3, which older NSH
/// runtimes cannot open. Both formats carry exactly one directory per
/// workspace in this layout, so keep a v3 backup and mirror the inverse view
/// that DSH 0.4 still declares compatible.
fn downgrade_workspace_storage_v3(dsh_home: &Path) -> Result<bool> {
    let path = dsh_home.join("storages").join("workspace.json");
    if !path.is_file() {
        return Ok(false);
    }
    let raw = fs::read(&path)?;
    let doc: Value = serde_json::from_slice(&raw)?;
    if doc.pointer("/unit/name").and_then(Value::as_str) != Some("workspace")
        || doc.pointer("/unit/version").and_then(Value::as_u64) != Some(3)
    {
        return Ok(false);
    }
    let Some(v2) = workspace_storage_v2_from_v3(&doc) else {
        return Ok(false);
    };
    let backups = dsh_home.join("backups");
    fs::create_dir_all(&backups)?;
    let stamp = crate::types::now_ms();
    let mut backup = backups.join(format!("workspace-v3-{stamp}.json"));
    let mut suffix = 1;
    while backup.exists() {
        backup = backups.join(format!("workspace-v3-{stamp}-{suffix}.json"));
        suffix += 1;
    }
    crate::store::write_atomic(&backup, &raw, false)?;
    crate::store::write_atomic(&path, &serde_json::to_vec_pretty(&v2)?, false)?;
    Ok(true)
}

// A cold profile can take over 30 seconds to initialize. Process exit and
// closed output still fail immediately without waiting for the full budget.
const LAUNCH_TIMEOUT: Duration = Duration::from_secs(90);

fn launch_wait_failure(error: mpsc::RecvTimeoutError, elapsed: Duration) -> Option<String> {
    match error {
        mpsc::RecvTimeoutError::Disconnected => {
            Some("dsh closed stdout before providing a local launch URL".into())
        }
        mpsc::RecvTimeoutError::Timeout if elapsed >= LAUNCH_TIMEOUT => Some(format!(
            "dsh timed out after {}s waiting for a local launch URL",
            LAUNCH_TIMEOUT.as_secs()
        )),
        mpsc::RecvTimeoutError::Timeout => None,
    }
}

fn read_launch_hint(stderr: impl Read, tx: mpsc::Sender<&'static str>) {
    let mut reader = BufReader::new(stderr);
    // Watch for known fatal diagnostics while the process is still alive. Never
    // propagate arbitrary plugin output, paths or credentials to the client.
    for bytes in reader.by_ref().take(1024 * 1024).split(b'\n').map_while(Result::ok) {
        let line = String::from_utf8_lossy(&bytes);
        let message = if line.contains("unknown option") && line.contains("--no-open") {
            "DSH CLI rejected --no-open"
        } else if line.contains(".credentials.yaml.lock") && line.contains("timed out waiting for the writer lock") {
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

fn read_login(stdout: impl Read, tx: mpsc::Sender<(String, String)>) {
    let mut reader = BufReader::new(stdout);
    // A plugin may print diagnostics in the Windows system encoding. Skip
    // that line, but never decode a malformed credential with substitutions.
    for bytes in reader.by_ref().split(b'\n').map_while(Result::ok) {
        let Ok(line) = std::str::from_utf8(&bytes) else {
            continue;
        };
        if let Some(parsed) = parse_login_line(line) {
            let _ = tx.send(parsed);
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
    sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[Pid::from_u32(pid)]), true);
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
        use mpsc::RecvTimeoutError::{Disconnected, Timeout};
        assert!(launch_wait_failure(Timeout, Duration::from_secs(31)).is_none());
        assert!(
            launch_wait_failure(Timeout, LAUNCH_TIMEOUT)
                .unwrap()
                .contains("timed out")
        );
        assert!(
            launch_wait_failure(Disconnected, Duration::ZERO)
                .unwrap()
                .contains("closed stdout")
        );
    }

    #[test]
    fn invalid_diagnostic_does_not_hide_a_later_login_line() {
        let (tx, rx) = mpsc::channel();
        read_login(&b"plugin \xff\xfe\r\nhttp://127.0.0.1:3123/?token=bad\xff\nhttp://127.0.0.1:4123/?token=valid\r\n"[..], tx);
        let (url, token) = rx.recv().unwrap();
        assert_eq!(url, "http://127.0.0.1:4123");
        assert_eq!(token, "valid");
    }

    #[test]
    fn login_output_and_token_stay_out_of_status_on_failure() {
        let dir = tempdir().unwrap();
        let runtime = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".to_owned(), 0);
        let (tx, rx) = mpsc::channel();
        read_login(&b"debug-secret\nhttp://127.0.0.1:4123/?token=private#secret\n"[..], tx);
        let (url, token) = rx.recv().unwrap();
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
        assert_eq!(pkg["dsh"]["profile"]["bundles"], serde_json::json!(OFFICIAL_NSH_BUNDLES));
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
        use axum::{Router, http::{HeaderMap, StatusCode, header}, response::IntoResponse, routing::get};

        let app = Router::new().route(
            "/",
            get(|| async {
                let mut headers = HeaderMap::new();
                headers.insert(header::SET_COOKIE, "dsh-auth-test=ok; Path=/".parse().unwrap());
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
            dsh_bin: crate::install::explicit_dsh()
                .unwrap_or_else(|| PathBuf::from("dsh"))
                .to_string_lossy()
                .into_owned(),
            dsh_version: Some(crate::install::DSH_VERSION.to_owned()),
            started_at: 1,
        };
        crate::store::write_atomic(&secret_path, &serde_json::to_vec(&ep).unwrap(), true).unwrap();

        let runtime = RuntimeSupervisor::new(dir.path().to_owned(), "nsh".to_owned(), 0);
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
        assert_eq!(runtime.status().dsh_pid, Some(std::process::id()));

        runtime.stop().unwrap();
        assert!(secret_path.exists());
        srv.abort();
    }

    #[test]
    fn workspace_storage_v3_downgrades_to_compatible_v2_with_backup() {
        let dir = tempdir().unwrap();
        let storages = dir.path().join("storages");
        fs::create_dir_all(&storages).unwrap();
        let path = storages.join("workspace.json");
        let original = serde_json::json!({
            "unit": { "name": "workspace", "version": 3 },
            "global": {
                "initialized": true,
                "defaultWorkspaceId": "ws-b",
                "workspaceIds": ["ws-a", "ws-b"],
                "archivedSessionIds": ["s-2"],
                "pinnedSessionIds": ["s-1"]
            },
            "tables": {
                "workspaces": {
                    "ws-a": {
                        "title": "A",
                        "defaultEnvironmentId": "env-a",
                        "sessionIds": ["s-1"],
                        "createdAt": "2026-01-01T00:00:00.000Z",
                        "updatedAt": "2026-01-02T00:00:00.000Z"
                    },
                    "ws-b": {
                        "title": "B",
                        "defaultEnvironmentId": "env-b",
                        "sessionIds": ["s-2"],
                        "createdAt": "2026-01-03T00:00:00.000Z",
                        "updatedAt": "2026-01-04T00:00:00.000Z"
                    }
                },
                "environments": {
                    "env-a": {
                        "resources": [{ "kind": "dir", "path": "C:\\work\\a" }],
                        "createdAt": "2026-01-01T00:00:00.000Z",
                        "updatedAt": "2026-01-02T00:00:00.000Z"
                    },
                    "env-b": {
                        "resources": [{ "kind": "dir", "path": "C:\\work\\b" }],
                        "createdAt": "2026-01-03T00:00:00.000Z",
                        "updatedAt": "2026-01-04T00:00:00.000Z"
                    }
                }
            }
        });
        let original_bytes = serde_json::to_vec_pretty(&original).unwrap();
        fs::write(&path, &original_bytes).unwrap();

        assert!(downgrade_workspace_storage_v3(dir.path()).unwrap());
        assert!(!downgrade_workspace_storage_v3(dir.path()).unwrap());

        let converted: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(converted["unit"]["version"], 2);
        assert_eq!(converted["global"], original["global"]);
        assert_eq!(
            converted["tables"]["workspaces"]["ws-a"]["path"],
            "C:\\work\\a"
        );
        assert_eq!(
            converted["tables"]["workspaces"]["ws-b"]["path"],
            "C:\\work\\b"
        );
        assert_eq!(
            converted["tables"]["workspaces"]["ws-a"]["sessionIds"],
            serde_json::json!(["s-1"])
        );
        assert!(converted["tables"].get("environments").is_none());

        let backups: Vec<_> = fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read(&backups[0]).unwrap(), original_bytes);
    }

    #[test]
    fn workspace_storage_downgrade_skips_ambiguous_or_newer_shapes() {
        let dir = tempdir().unwrap();
        let storages = dir.path().join("storages");
        fs::create_dir_all(&storages).unwrap();
        let path = storages.join("workspace.json");
        let multi = serde_json::json!({
            "unit": { "name": "workspace", "version": 3 },
            "global": {
                "initialized": true,
                "workspaceIds": ["ws-a"],
                "archivedSessionIds": [],
                "pinnedSessionIds": []
            },
            "tables": {
                "workspaces": {
                    "ws-a": {
                        "title": "A",
                        "defaultEnvironmentId": "env-a",
                        "sessionIds": [],
                        "createdAt": "t",
                        "updatedAt": "t"
                    }
                },
                "environments": {
                    "env-a": {
                        "resources": [
                            { "kind": "dir", "path": "C:\\a" },
                            { "kind": "dir", "path": "C:\\b" }
                        ],
                        "createdAt": "t",
                        "updatedAt": "t"
                    }
                }
            }
        });
        let bytes = serde_json::to_vec(&multi).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert!(!downgrade_workspace_storage_v3(dir.path()).unwrap());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert!(!dir.path().join("backups").exists());

        let v2 = serde_json::json!({
            "unit": { "name": "workspace", "version": 2 },
            "global": {},
            "tables": { "workspaces": {} }
        });
        let bytes = serde_json::to_vec(&v2).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert!(!downgrade_workspace_storage_v3(dir.path()).unwrap());
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }

    #[test]
    fn workspace_version_support_matches_runtime_generation() {
        assert!(!runtime_accepts_workspace_v3(Some("0.3.0-rc.5")));
        assert!(!runtime_accepts_workspace_v3(None));
        assert!(runtime_accepts_workspace_v3(Some("0.4.0-rc.1")));
        assert!(runtime_accepts_workspace_v3(Some("v0.4.0")));
        assert!(runtime_accepts_workspace_v3(Some("1.0.0")));
    }
}

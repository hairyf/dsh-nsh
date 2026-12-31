//! C boundary of DSH Go's runtime/ios/host/ios_host.cc. NodeMobile owns a
//! background thread in this process. Never signal or wait on the app's PID.
use super::{State, archive, launch_environment, runtime_dir};
use crate::runtime::{
    API_STARTUP_FAILED, LaunchedDsh, configure_ios, launch_progress, launch_wait_failure, managed,
};
use crate::types::DshBinaryInfo;
use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use std::ffi::{CStr, CString, c_char, c_int};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::ptr;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::time::sleep;

const HOST: &str = "Frameworks/DshNodeHost.framework/DshNodeHost";
const PAYLOAD: &str = "dsh-runtime/runtime.zip";
static NATIVE: OnceLock<Host> = OnceLock::new();
static FOREGROUND: Mutex<bool> = Mutex::new(true);
static START: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn bundle() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    Ok(exe
        .parent()
        .context("Missing iOS application bundle")?
        .to_owned())
}

pub(in crate::runtime) fn available() -> bool {
    bundle().is_ok_and(|app| {
        [
            HOST,
            PAYLOAD,
            "Frameworks/DshNodeHost.framework/worker-preload.cjs",
            "Frameworks/NodeMobile.framework/NodeMobile",
            "Frameworks/DshFlock.framework/DshFlock",
            "Frameworks/DshRequireBuiltin.framework/DshRequireBuiltin",
        ]
        .iter()
        .all(|file| app.join(file).is_file())
    })
}

type Start = unsafe extern "C" fn(
    *const c_char,
    *const c_char,
    *const c_char,
    *const c_char,
    *const c_char,
    *const c_char,
    *const c_char,
    c_int,
    *const *const c_char,
    *const *const c_char,
    *mut *mut c_char,
    *mut *mut c_char,
) -> c_int;
type GetText = unsafe extern "C" fn() -> *mut c_char;
type Free = unsafe extern "C" fn(*mut c_char);
type Lifecycle = unsafe extern "C" fn(c_int, c_int);
type Stop = unsafe extern "C" fn();

struct Host {
    start: Start,
    stop: Stop,
    lifecycle: Lifecycle,
    state: GetText,
    drain: GetText,
    free: Free,
}

#[derive(Deserialize)]
struct Event {
    kind: String,
    line: String,
}

impl Host {
    fn load(app: &Path) -> Result<&'static Self> {
        if let Some(host) = NATIVE.get() {
            return Ok(host);
        }
        let path = CString::new(app.join(HOST).as_os_str().as_encoded_bytes())?;
        // SAFETY: the signed framework has a fixed location in the bundle and
        // remains loaded for the process lifetime, including between runs.
        let handle = unsafe { libc::dlopen(path.as_ptr(), libc::RTLD_NOW | libc::RTLD_GLOBAL) };
        ensure!(!handle.is_null(), "Cannot load the iOS engine framework");
        macro_rules! symbol {
            ($name:literal, $signature:ty) => {{
                // SAFETY: each symbol below uses the exact DSH Go C ABI.
                let address = unsafe { libc::dlsym(handle, $name.as_ptr()) };
                ensure!(!address.is_null(), "Missing iOS engine symbol");
                unsafe { std::mem::transmute::<*mut libc::c_void, $signature>(address) }
            }};
        }
        let host = Self {
            start: symbol!(c"dsh_host_start", Start),
            stop: symbol!(c"dsh_host_stop", Stop),
            lifecycle: symbol!(c"dsh_host_set_lifecycle", Lifecycle),
            state: symbol!(c"dsh_host_state", GetText),
            drain: symbol!(c"dsh_host_drain", GetText),
            free: symbol!(c"dsh_host_free", Free),
        };
        let foreground = FOREGROUND.lock().unwrap();
        let host = NATIVE.get_or_init(|| host);
        // SAFETY: the host serializes lifecycle updates with native start/stop.
        unsafe { (host.lifecycle)(i32::from(*foreground), 0) };
        Ok(host)
    }

    fn snapshot<T: serde::de::DeserializeOwned>(&self, getter: GetText) -> Result<T> {
        // SAFETY: the getter returns an owned, NUL-terminated JSON snapshot.
        // Deserialize owned strings, then release it even on a decode failure.
        unsafe {
            let text = getter();
            ensure!(!text.is_null(), "iOS runtime did not report a state");
            let result = serde_json::from_slice(CStr::from_ptr(text).to_bytes());
            (self.free)(text);
            result.context("Invalid iOS engine state")
        }
    }

    fn state(&self) -> Result<State> {
        self.snapshot(self.state)
    }

    fn events(&self) -> Vec<Event> {
        // A non-UTF-8 plugin log can spoil one batch. Readiness and credentials
        // always come from the independently decoded native state.
        self.snapshot(self.drain).unwrap_or_default()
    }

    fn begin(&self, paths: [&Path; 7], env: Vec<(String, String)>) -> Result<()> {
        let paths = paths
            .iter()
            .map(|path| CString::new(path.as_os_str().as_encoded_bytes()))
            .collect::<Result<Vec<_>, _>>()?;
        let env = env
            .into_iter()
            .map(|(key, value)| Ok((CString::new(key)?, CString::new(value)?)))
            .collect::<Result<Vec<_>>>()?;
        let keys: Vec<_> = env.iter().map(|(key, _)| key.as_ptr()).collect();
        let values: Vec<_> = env.iter().map(|(_, value)| value.as_ptr()).collect();
        // SAFETY: dsh_host_start copies all inputs before returning. Its error
        // outputs are optional. Do not export private paths or logs to the UI.
        let status = unsafe {
            (self.start)(
                paths[0].as_ptr(),
                paths[1].as_ptr(),
                paths[2].as_ptr(),
                paths[3].as_ptr(),
                paths[4].as_ptr(),
                paths[5].as_ptr(),
                paths[6].as_ptr(),
                env.len().try_into()?,
                keys.as_ptr(),
                values.as_ptr(),
                ptr::null_mut(),
                ptr::null_mut(),
            )
        };
        ensure!(status == 0, "iOS engine rejected startup");
        Ok(())
    }
}

pub(in crate::runtime) fn set_foreground(foreground: bool) {
    let mut current = FOREGROUND.lock().unwrap();
    *current = foreground;
    if let Some(host) = NATIVE.get() {
        // No background execution grant has been claimed by this app.
        unsafe { (host.lifecycle)(i32::from(foreground), 0) };
    }
}

pub(in crate::runtime) fn running() -> bool {
    NATIVE
        .get()
        .is_some_and(|host| host.state().is_ok_and(|state| state.phase == "running"))
}

pub(in crate::runtime) async fn wait_stopped() -> Result<()> {
    let Some(host) = NATIVE.get() else {
        return Ok(());
    };
    let start = Instant::now();
    while host.state()?.phase == "stopping" {
        ensure!(
            start.elapsed() < Duration::from_secs(15),
            "iOS engine is still stopping"
        );
        sleep(Duration::from_millis(100)).await;
    }
    ensure!(
        matches!(host.state()?.phase.as_str(), "idle" | "exited" | "error"),
        "iOS engine is running"
    );
    Ok(())
}

pub(in crate::runtime) fn stop() -> Result<()> {
    if let Some(host) = NATIVE.get() {
        // Asynchronous. The next start waits for State() to join the worker.
        unsafe { (host.stop)() };
    }
    Ok(())
}

// Cancellation while waiting for the URL must retire the accepted worker.
struct PendingStart(bool);
impl Drop for PendingStart {
    fn drop(&mut self) {
        if self.0 {
            let _ = stop();
        }
    }
}

pub(in crate::runtime) async fn start(
    home: &Path,
    profile: &str,
    safe_mode: bool,
    progress: impl Fn(&str, u8, &str),
) -> Result<LaunchedDsh> {
    let _start = START.lock().await;
    let app = bundle()?;
    let home = home.canonicalize()?;
    ensure!(
        home.ends_with("rootfs/root/.dsh"),
        "Invalid iOS guest layout"
    );
    let user = home.parent().unwrap();
    let guest = user.parent().unwrap();
    let tree = runtime_dir(&home);
    let workspace = user.join("workspace");
    let cache = guest.with_file_name("cache");
    let linux = guest.with_file_name("linux-tools");
    for dir in [&user.join(".agents"), &workspace, &cache, &linux] {
        std::fs::create_dir_all(dir)?;
        ensure!(
            dir.canonicalize()? == *dir,
            "Redirected iOS runtime directory"
        );
    }
    let host = Host::load(&app)?;
    wait_stopped().await?;
    progress("verify", 5, "verifying iOS runtime");
    let payload = app.join(PAYLOAD);
    let destination = tree.clone();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let install = tokio::task::spawn_blocking(move || {
        archive::install(&payload, &destination, |percent| {
            let _ = tx.send(percent);
        })
    });
    while let Some(percent) = rx.recv().await {
        progress("extract", percent, "installing bundled DSH runtime");
    }
    install.await??;
    let entry = tree.join(managed::ENTRY);
    let mut cmd = Command::new(&entry);
    configure_ios(&mut cmd, &home, profile, safe_mode)?;
    progress("start", 0, "starting local DSH runtime");
    host.begin(
        [
            &tree,
            guest,
            &home,
            &cache,
            &app.join("Frameworks"),
            &linux,
            &workspace,
        ],
        launch_environment(&cmd, profile)?,
    )?;
    let mut pending = PendingStart(true);
    let started = Instant::now();
    let mut last_progress = started;
    let mut stage = "start";
    let (base_url, launch_token) = loop {
        let state = host.state()?;
        match state.phase.as_str() {
            "running" => break state.credentials()?,
            "starting" => {}
            _ => bail!("iOS DSH exited before providing a local launch URL"),
        }
        for event in host
            .events()
            .into_iter()
            .filter(|event| event.kind == "log")
        {
            if event.line.trim() == "nsh-api-entry: startup failed" {
                bail!(API_STARTUP_FAILED);
            }
            if let Some((next, message)) = launch_progress(&event.line) {
                last_progress = Instant::now();
                if next != stage {
                    stage = next;
                    progress(stage, 0, message);
                }
            }
        }
        if let Some(reason) = launch_wait_failure(false, started.elapsed(), last_progress.elapsed())
        {
            bail!("{reason} (stage: {stage})");
        }
        sleep(Duration::from_millis(120)).await;
    };
    pending.0 = false;
    progress("connect", 99, "connecting to local DSH runtime");
    Ok(LaunchedDsh {
        base_url,
        launch_token,
        pid: std::process::id(),
        binary: DshBinaryInfo {
            path: entry.to_string_lossy().into_owned(),
            version: Some(super::DSH_VERSION.to_owned()),
            source: "bundled-ios".to_owned(),
        },
    })
}

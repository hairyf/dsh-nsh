use dsh_nsh_server::http::start_http_server;
use dsh_nsh_server::service::DshNshService;
use dsh_nsh_server::types::{RuntimePhase, RuntimeStatus, ServerEvent};
use nsh_core::prelude::*;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use tokio::runtime::Runtime;
use tokio::sync::{broadcast, oneshot};

#[cfg(windows)]
mod browser_capture;
mod extensions;
mod local_footprint;
mod pair_scan;
#[cfg(target_os = "android")]
mod scan_android;
mod awake;

#[native_components(android)]
fn components(components: &nsh::Components) {
    scan_android::register(components);
}

static SHARED_RT: OnceLock<Runtime> = OnceLock::new();

struct Launch {
    safe_mode: bool,
    cancel: Option<oneshot::Sender<()>>,
    id: Arc<()>,
}

#[derive(Clone)]
struct SharedBackend {
    service: Arc<DshNshService>,
    server_started: Arc<Mutex<bool>>,
    launching: Arc<Mutex<Option<Launch>>>,
}

static SHARED_BACKENDS: OnceLock<Mutex<HashMap<(String, String), SharedBackend>>> = OnceLock::new();

fn shared_backends() -> &'static Mutex<HashMap<(String, String), SharedBackend>> {
    SHARED_BACKENDS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn shared_runtime() -> &'static Runtime {
    SHARED_RT.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("failed to build shared tokio runtime for dsh-native")
    })
}

/// Registers the `dsh-native` NSH module exposing the unified Rust server bridge.
#[native_module("dsh-native")]
fn native(registry: &mut Registry) {
    registry.class::<Backend>();
    registry.class::<pair_scan::PairScan>();
    registry.module::<dsh_notifications::NativeNotifications>();
}

/// Unified local and remote DeepSeek Harness backend bridge shared by `client/app` and `client/tui`.
#[class]
pub struct Backend {
    awake: Mutex<Option<awake::Guard>>,
    service: Arc<DshNshService>,
    ssh: Arc<dsh_nsh_server::ssh_workspace::Workspace>,
    home: String,
    profile: String,
    port: u16,
    server_started: Arc<Mutex<bool>>,
    launching: Arc<Mutex<Option<Launch>>>,
    event_rx: Arc<Mutex<broadcast::Receiver<ServerEvent>>>,
}

// Keep the single-flight reservation through the handshake, including failure or worker panic.
fn start_if_needed(
    backend: &Backend,
    safe_mode: bool,
    connect: impl FnOnce(Arc<DshNshService>, oneshot::Receiver<()>) -> bool + Send + 'static,
) -> Option<tokio::task::JoinHandle<()>> {
    let mut launching = backend.launching.lock().unwrap();
    let status = backend.service.runtime_status();
    if launching
        .as_ref()
        .is_some_and(|attempt| attempt.cancel.is_some())
        || (launching.is_none() && status.connected && status.safe_mode == safe_mode)
    {
        return None;
    }
    let id = Arc::new(());
    let (cancel, cancelled) = oneshot::channel();
    *launching = Some(Launch {
        safe_mode,
        cancel: Some(cancel),
        id: id.clone(),
    });
    let running = Arc::clone(&backend.launching);
    let service = Arc::clone(&backend.service);
    Some(shared_runtime().spawn(async move {
        // The installer and child supervision contain synchronous I/O. Keep them off
        // both the native UI thread and Tokio's async worker pool.
        let worker = Arc::clone(&service);
        let result = tokio::task::spawn_blocking(move || connect(worker, cancelled)).await;
        let mut current = running.lock().unwrap();
        // An immediate retry may already have reserved the next launch.
        if !current
            .as_ref()
            .is_some_and(|attempt| Arc::ptr_eq(&attempt.id, &id))
        {
            return;
        }
        let attempt = current.take().unwrap();
        if attempt.cancel.is_some() && !matches!(result, Ok(true)) {
            service.runtime.record_startup_failure();
            service.emit(ServerEvent::RuntimeChanged {
                status: service.runtime_status(),
            });
        }
    }))
}

fn cancelled_status(mut status: RuntimeStatus) -> RuntimeStatus {
    status.phase = RuntimePhase::Stopped;
    status.connected = false;
    status.dsh_pid = None;
    status.dsh_url = None;
    status.last_error = None;
    status.engine_mismatch = None;
    status.installation = None;
    status
}

// Cancellation only signals the worker. Never wait for extraction, a login
// timeout or child reaping on the thread serving the UI's stop action.
fn cancel_launch(backend: &Backend) -> Option<String> {
    let mut launching = backend.launching.lock().unwrap();
    let attempt = launching.as_mut()?;
    if let Some(cancel) = attempt.cancel.take() {
        cancel.send(()).ok()?;
    }
    let status = cancelled_status(backend.service.runtime_status());
    Some(serde_json::json!({ "ok": true, "value": status }).to_string())
}

#[class]
impl Backend {
    /// Creates a backend configured with optional DSH home directory, profile name, server port, and client tag.
    pub fn new(
        home: Option<String>,
        profile: Option<String>,
        port: Option<u32>,
        client: Option<String>,
    ) -> Self {
        let resolved_home = home.unwrap_or_else(dsh_nsh_server::default_home);
        let resolved_profile =
            profile.unwrap_or_else(|| dsh_nsh_server::DEFAULT_PROFILE.to_owned());
        let resolved_port = port
            .and_then(|p| u16::try_from(p).ok())
            .unwrap_or(dsh_nsh_server::DEFAULT_PORT);

        let key = (resolved_home.clone(), resolved_profile.clone());
        let shared = {
            let mut map = shared_backends().lock().unwrap();
            map.entry(key)
                .or_insert_with(|| {
                    let service = Arc::new(
                        DshNshService::new_with_client(
                            PathBuf::from(&resolved_home),
                            resolved_profile.clone(),
                            resolved_port,
                            client,
                        )
                        .expect("failed to initialize DshNshService"),
                    );
                    SharedBackend {
                        service,
                        server_started: Arc::new(Mutex::new(false)),
                        launching: Arc::new(Mutex::new(None)),
                    }
                })
                .clone()
        };
        let rx = shared.service.subscribe();

        Self {
            awake: Mutex::new(None),
            service: shared.service,
            ssh: Default::default(),
            home: resolved_home,
            profile: resolved_profile,
            port: resolved_port,
            server_started: shared.server_started,
            launching: shared.launching,
            event_rx: Arc::new(Mutex::new(rx)),
        }
    }

    /// Hold an idle sleep inhibitor for this desktop client while work is running.
    pub fn keep_awake(&self, enabled: bool) -> bool {
        let mut guard = self.awake.lock().unwrap();
        if !enabled {
            *guard = None;
        } else if guard.is_none() {
            *guard = awake::Guard::acquire();
        }
        guard.is_some() == enabled
    }

    /// Local only: capture a measured WebView rectangle in logical client coordinates.
    pub fn capture_webview_png(&self, rect_json: String) -> String {
        #[cfg(windows)]
        {
            browser_capture::capture(&rect_json)
                .unwrap_or_else(|error| serde_json::json!({"error": error}))
                .to_string()
        }
        #[cfg(not(windows))]
        {
            let _ = rect_json;
            r#"{"error":"WebView capture requires Windows"}"#.to_owned()
        }
    }

    /// Returns the unified backend crate version string.
    pub fn version(&self) -> String {
        dsh_nsh_server::VERSION.to_owned()
    }

    /// The grants of this receiving device, including revocation markers.
    pub fn extension_grants(&self) -> Result<String, String> {
        let grants = extension_trust::visible_grants(extension_trust::directory()?)?;
        serde_json::to_string(&grants).map_err(|e| e.to_string())
    }

    /// Block future activation before requesting runtime uninstall.
    pub fn revoke_extension(&self, id: String) -> Result<(), String> {
        extension_trust::change(extension_trust::directory()?, &id, None)
    }

    /// Verify an extension and return its bytes only after native consent.
    pub async fn approve_extension(
        this: Instance<Self>,
        name: String,
        id: String,
        root: String,
        data: String,
        zh: bool,
    ) -> Result<Vec<u8>, String> {
        let _ = this;
        extensions::approve(name, id, root, data, zh).await
    }

    /// Returns the resolved DSH home directory path.
    pub fn default_home(&self) -> String {
        self.home.clone()
    }

    /// Returns the active DSH profile name (default `"nsh"`).
    pub fn profile(&self) -> String {
        self.profile.clone()
    }

    /// Returns the active unified HTTP/WS server port.
    pub fn port(&self) -> u32 {
        u32::from(self.service.runtime_status().server_port)
    }

    /// Returns the loopback URL of the unified backend server.
    pub fn server_url(&self) -> String {
        self.service.runtime_status().server_url
    }

    /// Returns the session bearer token for authenticating local or paired HTTP/WS clients.
    pub fn auth_token(&self) -> String {
        self.service.auth_token.clone()
    }

    /// Returns the initial workspace, session, runtime, and settings snapshot as JSON.
    pub fn bootstrap_json(&self) -> String {
        self.service.bootstrap_snapshot().to_string()
    }

    /// Whether this app can start a local engine from its bundled resources.
    pub fn local_runtime_available(&self) -> bool {
        #[cfg(target_os = "ios")]
        {
            std::path::Path::new(&self.home).ends_with("rootfs/root/.dsh")
                && dsh_nsh_server::runtime::ios_runtime_available()
        }
        #[cfg(not(target_os = "ios"))]
        {
            true
        }
    }

    /// Forward app lifecycle changes to the in-process NodeMobile host.
    pub fn set_local_runtime_foreground(&self, foreground: bool) {
        #[cfg(target_os = "ios")]
        dsh_nsh_server::runtime::set_ios_foreground(foreground);
        #[cfg(not(target_os = "ios"))]
        let _ = foreground;
    }

    /// Measure the client device without starting or dispatching to a runtime.
    pub async fn local_footprint(this: Instance<Self>) -> Result<String, String> {
        let home = this.with(|backend| PathBuf::from(&backend.home));
        shared_runtime()
            .spawn_blocking(move || local_footprint::snapshot(&home).to_string())
            .await
            .map_err(|_| "footprint/unavailable".to_owned())
    }

    /// Export from the local supervisor only, outside the dispatch and gateway protocols.
    pub async fn export_logs(
        this: Instance<Self>,
        context: Option<String>,
    ) -> Result<Vec<u8>, String> {
        let runtime = this.with(|backend| Arc::clone(&backend.service.runtime));
        shared_runtime()
            .spawn_blocking(move || {
                let context = context
                    .as_deref()
                    .and_then(|s| serde_json::from_str(s).ok())
                    .unwrap_or_default();
                runtime.export_logs(&context, nsh_core::log_file::path())
            })
            .await
            .map_err(|_| "logs/unavailable".to_owned())?
            .map_err(|_| "logs/unavailable".to_owned())
    }

    /// Record a recognized client action without payloads in the local event journal.
    pub fn client_event(&self, event: String) {
        self.service.runtime.client_event(event);
    }

    /// Starts detection, verified installation if needed, launch and login off the UI thread.
    pub fn start_runtime(&self, safe_mode: bool) -> String {
        drop(start_if_needed(self, safe_mode, move |service, cancel| {
            shared_runtime()
                .block_on(service.start_local_runtime(safe_mode, cancel))
                .is_ok_and(|status| status.connected)
        }));
        self.runtime_snapshot()
    }

    /// Returns only in-memory public state, without draining the application's event stream.
    pub fn runtime_snapshot(&self) -> String {
        let launching = self.launching.lock().unwrap();
        let mut status = self.service.runtime_status();
        if launching
            .as_ref()
            .is_some_and(|attempt| attempt.cancel.is_none())
        {
            return serde_json::json!({ "busy": false, "status": cancelled_status(status) })
                .to_string();
        }
        let mut snapshot = serde_json::json!({ "busy": launching.is_some() });
        if let Some(attempt) = launching.as_ref() {
            let safe_mode = attempt.safe_mode;
            if status.safe_mode != safe_mode
                || matches!(status.phase, RuntimePhase::Stopped | RuntimePhase::Error)
            {
                // The worker may not have started yet; don't show the previous attempt's error.
                status.phase = RuntimePhase::Detecting;
                status.safe_mode = safe_mode;
                status.connected = false;
                status.last_error = None;
                status.installation = None;
            }
            if let Some(progress) = self.service.runtime.startup_progress() {
                snapshot["progress"] = serde_json::json!(progress);
            }
        } else if let Some(error) = &status.last_error {
            snapshot["error"] = serde_json::json!(error);
        }
        snapshot["status"] = serde_json::json!(status);
        snapshot.to_string()
    }

    /// Drains pending real-time backend events and returns them as a JSON array string.
    pub fn poll_events_json(&self) -> String {
        let mut rx = self.event_rx.lock().unwrap();
        let mut events = Vec::new();
        loop {
            match rx.try_recv() {
                Ok(ev) => events.push(ev),
                Err(broadcast::error::TryRecvError::Lagged(_)) => continue,
                Err(_) => break,
            }
        }
        serde_json::to_string(&events).unwrap_or_else(|_| "[]".to_owned())
    }

    /// Starts the embedded loopback HTTP/WS and translating model-gateway server if not already running.
    pub fn start_server(&self) -> String {
        let mut started = self.server_started.lock().unwrap();
        if !*started {
            let svc = Arc::clone(&self.service);
            let preferred_port = self.port;
            let res = shared_runtime().block_on(async move {
                start_http_server(svc, "127.0.0.1", preferred_port).await
            });
            match res {
                Ok((addr, _handle)) => {
                    *started = true;
                    return serde_json::json!({
                        "ok": true,
                        "url": format!("http://{addr}"),
                        "port": addr.port(),
                        "token": self.service.auth_token
                    })
                    .to_string();
                }
                Err(err) => {
                    return serde_json::json!({
                        "ok": false,
                        "error": err.to_string()
                    })
                    .to_string();
                }
            }
        }
        let st = self.service.runtime_status();
        serde_json::json!({
            "ok": true,
            "url": st.server_url,
            "port": st.server_port,
            "token": self.service.auth_token
        })
        .to_string()
    }

    /// Fetch a visible transcript image without blocking the UI on the host RPC.
    pub async fn session_image(this: Instance<Self>, session_id: String, attachment_id: String) -> Result<String, String> {
        let service = this.with(|backend| Arc::clone(&backend.service));
        shared_runtime().spawn(async move {
            let params = serde_json::json!({"sessionId":session_id,"attachmentId":attachment_id});
            match service.dispatch("sessions/attachment", params).await {
                Ok(serde_json::Value::String(src)) => Ok(src),
                _ => Err("image/unavailable".to_owned()),
            }
        }).await.map_err(|_| "image/unavailable".to_owned())?
    }

    /// Dispatches a unified backend action with JSON-encoded parameters and returns a JSON response envelope.
    pub fn dispatch(&self, action: String, params_json: String) -> String {
        let params: serde_json::Value = match serde_json::from_str(&params_json) {
            Ok(v) => v,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "error": format!("invalid JSON params: {err}")
                })
                .to_string();
            }
        };

        if action == "mobile/beginSwitch" {
            let ticket = self.service.begin_mobile_switch();
            return serde_json::json!({"ok":true, "value":ticket}).to_string();
        }
        if action == "mobile/cancelSwitch" {
            let ticket = params["ticket"].as_str().unwrap_or_default();
            let cancelled = self.service.cancel_mobile_switch(ticket);
            return serde_json::json!({"ok":true, "value":cancelled}).to_string();
        }
        if action == "runtime/stop"
            && let Some(response) = cancel_launch(self)
        {
            return response;
        }
        let svc = Arc::clone(&self.service);
        let outcome = shared_runtime().block_on(async move { svc.dispatch(&action, params).await });
        match outcome {
            Ok(value) => serde_json::json!({ "ok": true, "value": value }).to_string(),
            Err(err) => serde_json::json!({ "ok": false, "error": err.to_string() }).to_string(),
        }
    }

    /// Async non-blocking variant of `dispatch` for slow host RPCs (plugins, MCP, schedules).
    pub async fn dispatch_async(
        this: Instance<Self>,
        action: String,
        params_json: String,
    ) -> String {
        let params: serde_json::Value = match serde_json::from_str(&params_json) {
            Ok(v) => v,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "error": format!("invalid JSON params: {err}")
                })
                .to_string();
            }
        };
        if action == "runtime/stop"
            && let Some(response) = this.with(cancel_launch)
        {
            return response;
        }
        let (svc, ssh) =
            this.with(|backend| (Arc::clone(&backend.service), Arc::clone(&backend.ssh)));
        // Device selection and removal are local UI operations, never HTTP RPCs.
        if matches!(
            action.as_str(),
            "mobile/switch" | "mobile/uninstall" | "mobile/installed"
        ) {
            let outcome = shared_runtime()
                .spawn_blocking(move || match action.as_str() {
                    "mobile/switch" => shared_runtime().block_on(svc.switch_mobile(params)),
                    "mobile/uninstall" => shared_runtime().block_on(svc.uninstall_mobile_runtime()),
                    _ => Ok(serde_json::json!(svc.local_installed())),
                })
                .await;
            return match outcome {
                Ok(Ok(value)) => serde_json::json!({ "ok": true, "value": value }).to_string(),
                Ok(Err(err)) => {
                    serde_json::json!({ "ok": false, "error": err.to_string() }).to_string()
                }
                Err(err) => {
                    serde_json::json!({ "ok": false, "error": err.to_string() }).to_string()
                }
            };
        }
        let outcome = shared_runtime()
            .spawn(async move {
                // SSH uses the desktop user's agent and known_hosts. Never expose
                // this channel through the paired-device HTTP dispatcher.
                if let Some(op) = action.strip_prefix("sshWorkspace/") {
                    ssh.dispatch(&svc, op, params).await
                } else if let Some(op) = action.strip_prefix("workspaceImport/") {
                    svc.workspace_import(op, params).await
                } else {
                    svc.dispatch(&action, params).await
                }
            })
            .await;
        match outcome {
            Ok(Ok(value)) => serde_json::json!({ "ok": true, "value": value }).to_string(),
            Ok(Err(err)) => serde_json::json!({ "ok": false, "error": err.to_string() }).to_string(),
            Err(err) => serde_json::json!({ "ok": false, "error": err.to_string() }).to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_start_is_nonblocking_single_flight_and_retryable() {
        let tmp = std::env::temp_dir().join(format!("dsh-runtime-test-{}", std::process::id()));
        let backend = Backend::new(Some(tmp.to_string_lossy().into_owned()), None, Some(0), None);
        let snapshot = || {
            let raw = backend.runtime_snapshot();
            assert!(!raw.contains(&backend.auth_token()));
            serde_json::from_str::<serde_json::Value>(&raw).unwrap()
        };
        assert_eq!(snapshot()["status"]["phase"], "stopped");
        let (release, wait) = std::sync::mpsc::channel();
        let first = start_if_needed(&backend, false, move |_, _| {
            wait.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
            false
        }).unwrap();
        assert_eq!(snapshot()["busy"], true);
        assert!(start_if_needed(&backend, false, |_, _| unreachable!()).is_none());
        release.send(()).unwrap();
        shared_runtime().block_on(first).unwrap();

        let failed = snapshot();
        assert_eq!(failed["busy"], false);
        assert_eq!(failed["status"]["phase"], "error");
        assert!(failed["error"].is_string());
        let events: serde_json::Value = serde_json::from_str(&backend.poll_events_json()).unwrap();
        assert_eq!(events[0]["type"], "runtime-changed");

        let retry = start_if_needed(&backend, false, |service, _| {
            service.runtime.set_connected(true);
            true
        }).unwrap();
        shared_runtime().block_on(retry).unwrap();
        let ready = snapshot();
        assert_eq!(ready["busy"], false);
        assert_eq!(ready["status"]["connected"], true);
        assert!(ready.get("error").is_none());
        assert!(start_if_needed(&backend, false, |_, _| unreachable!()).is_none());
        let _ = std::fs::remove_dir_all(tmp);
    }

    #[test]
    fn cancelled_launch_releases_the_ui_and_late_failure_cannot_replace_retry() {
        let tmp = std::env::temp_dir().join(format!("dsh-cancel-test-{}", std::process::id()));
        let backend = Backend::new(
            Some(tmp.to_string_lossy().into_owned()),
            None,
            Some(0),
            None,
        );
        let (release, wait) = std::sync::mpsc::channel();
        let first = start_if_needed(&backend, false, move |_, cancel| {
            cancel.blocking_recv().unwrap();
            wait.recv_timeout(std::time::Duration::from_secs(5))
                .unwrap();
            false
        })
        .unwrap();
        let stopped: serde_json::Value =
            serde_json::from_str(&backend.dispatch("runtime/stop".to_owned(), "{}".to_owned()))
                .unwrap();
        assert_eq!(stopped["value"]["phase"], "stopped");
        let snapshot =
            || serde_json::from_str::<serde_json::Value>(&backend.runtime_snapshot()).unwrap();
        assert_eq!(snapshot()["busy"], false);
        let retry = start_if_needed(&backend, true, |service, _| {
            service.runtime.set_connected(true);
            true
        })
        .unwrap();
        shared_runtime().block_on(retry).unwrap();
        release.send(()).unwrap();
        shared_runtime().block_on(first).unwrap();
        assert_eq!(snapshot()["status"]["connected"], true);
        assert_eq!(backend.poll_events_json(), "[]");
        let _ = std::fs::remove_dir_all(tmp);
    }

    #[test]
    fn backend_dispatches_and_starts_server() {
        let tmp = std::env::temp_dir().join(format!("dsh-native-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let backend = Backend::new(
            Some(tmp.to_string_lossy().into_owned()),
            Some("nsh".to_owned()),
            Some(0),
            Some("tui".to_owned()),
        );
        assert_eq!(backend.profile(), "nsh");

        let boot: serde_json::Value = serde_json::from_str(&backend.bootstrap_json()).unwrap();
        assert_eq!(boot["runtime"]["profile"], "nsh");

        let started: serde_json::Value = serde_json::from_str(&backend.start_server()).unwrap();
        assert_eq!(started["ok"], true);

        let created: serde_json::Value = serde_json::from_str(
            &backend.dispatch(
                "workspaces/create".to_owned(),
                serde_json::json!({"path": tmp, "name": "Native Test"}).to_string(),
            ),
        )
        .unwrap();
        assert_eq!(created["ok"], false);

        let events: serde_json::Value = serde_json::from_str(&backend.poll_events_json()).unwrap();
        assert!(events.is_array());
        let listed = backend.dispatch("workspaces/list".to_owned(), "{}".to_owned());
        let listed: serde_json::Value = serde_json::from_str(&listed).unwrap();
        assert_eq!(listed["ok"], false);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn backend_instances_share_service_for_same_home_and_profile() {
        let tmp = std::env::temp_dir().join(format!("dsh-shared-singleton-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let home = tmp.to_string_lossy().into_owned();
        let a = Backend::new(Some(home.clone()), Some("shared".to_owned()), Some(0), None);
        let b = Backend::new(Some(home), Some("shared".to_owned()), Some(0), Some("tui".to_owned()));
        assert_eq!(a.auth_token(), b.auth_token());

        let created: serde_json::Value = serde_json::from_str(
            &a.dispatch(
                "folders/create".to_owned(),
                serde_json::json!({"name": "Shared Folder"}).to_string(),
            ),
        )
        .unwrap();
        assert_eq!(created["ok"], true);
        let id = created["value"]["id"].as_str().unwrap();

        let boot_b: serde_json::Value = serde_json::from_str(&b.bootstrap_json()).unwrap();
        assert!(boot_b["folders"]
            .as_array()
            .unwrap()
            .iter()
            .any(|workspace| workspace["id"] == id));

        let _ = std::fs::remove_dir_all(&tmp);
    }
}

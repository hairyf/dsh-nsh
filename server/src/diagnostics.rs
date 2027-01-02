//! A bounded, device-local journal. Only typed events go to disk and into the ZIP.
use crate::{
    runtime::RuntimeSupervisor,
    types::{RuntimePhase, now_ms},
};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Cursor, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};
use zip::{ZipWriter, write::SimpleFileOptions};

const LIMIT: u64 = 256 * 1024;

mod snapshot;

fn version(raw: &str) -> Option<String> {
    let v = semver::Version::parse(raw.trim_start_matches('v')).ok()?;
    let mut safe = format!("{}.{}.{}", v.major, v.minor, v.patch);
    if let Some((label, number)) = v.pre.as_str().split_once('.')
        && matches!(label, "rc" | "alpha" | "beta")
        && let Ok(n) = number.parse::<u32>()
    {
        safe.push_str(&format!("-{label}.{n}"));
    }
    Some(safe)
}

fn error_code(error: &anyhow::Error) -> &'static str {
    if let Some(npm) = error.downcast_ref::<crate::install::NpmFailure>() {
        return npm.code();
    }
    if error.is::<crate::types::EngineMismatch>() {
        return "VERSION_MISMATCH";
    }
    if error.is::<tokio::time::error::Elapsed>() {
        return "ETIMEDOUT";
    }
    if let Some(http) = error.downcast_ref::<reqwest::Error>() {
        return if http.is_timeout() {
            "ETIMEDOUT"
        } else {
            "FETCH_ERROR"
        };
    }
    if let Some(io) = error.downcast_ref::<std::io::Error>() {
        return match io.kind() {
            std::io::ErrorKind::StorageFull => "ENOSPC",
            std::io::ErrorKind::PermissionDenied => "EACCES",
            std::io::ErrorKind::TimedOut => "ETIMEDOUT",
            std::io::ErrorKind::ConnectionRefused => "ECONNREFUSED",
            _ => "IO",
        };
    }
    if error.is::<crate::runtime::StartupExit>() {
        return "EARLY_EXIT";
    }
    classify(&error.to_string())
}

fn classify(message: &str) -> &'static str {
    let lower = message.to_ascii_lowercase();
    for (needle, code) in [
        ("bad-link", "INVALID_PAIR_LINK"),
        ("not found", "NOT_FOUND"),
        ("timed out", "ETIMEDOUT"),
        ("timeout", "ETIMEDOUT"),
        ("超时", "ETIMEDOUT"),
        ("refused", "ECONNREFUSED"),
        ("unreachable", "ENETUNREACH"),
        ("denied", "EACCES"),
        ("permission", "EACCES"),
        ("禁止", "EACCES"),
        ("no space", "ENOSPC"),
        ("cancel", "CANCELLED"),
        ("expired", "EXPIRED"),
        ("auth", "AUTH"),
        ("login", "AUTH"),
        ("unauthorized", "AUTH"),
        ("version", "VERSION_MISMATCH"),
        ("disconnected", "DISCONNECTED"),
        ("not connected", "DISCONNECTED"),
        ("未连接", "DISCONNECTED"),
        ("unavailable", "UNAVAILABLE"),
        ("invalid", "INVALID_INPUT"),
        ("无效", "INVALID_INPUT"),
        ("loader", "PLUGIN_LOAD"),
        ("busy", "BUSY"),
        ("lock", "BUSY"),
    ] {
        if lower.contains(needle) {
            return code;
        }
    }
    message
        .split(|ch: char| !ch.is_ascii_alphanumeric() && ch != '_')
        .find_map(crate::install::npm_code)
        .unwrap_or("FAILED")
}

fn known_code(code: &str) -> bool {
    crate::install::npm_code(code).is_some()
        || matches!(
            code,
            "NPM_UNAVAILABLE"
                | "VERSION_MISMATCH"
                | "FAILED"
                | "IO"
                | "EARLY_EXIT"
                | "NOT_FOUND"
                | "INVALID_PAIR_LINK"
                | "CANCELLED"
                | "EXPIRED"
                | "AUTH"
                | "DISCONNECTED"
                | "UNAVAILABLE"
                | "INVALID_INPUT"
                | "PLUGIN_LOAD"
                | "BUSY"
        )
}

const ACTIONS: &[&str] = &[
    "runtime/environmentSource",
    "runtime/environmentSave",
    "runtime/updateCheck",
    "runtime/updateApply",
    "runtime/updateUseBaseline",
    "runtime/ensure",
    "runtime/stop",
    "runtime/doctor",
    "runtime/proxyTest",
    "sessions/create",
    "sessions/prompt",
    "sessions/selectModel",
    "sessions/cancel",
    "sessions/compact",
    "sessions/archive",
    "sessions/fork",
    "sessions/delete",
    "sessions/get",
    "sessions/setPermission",
    "providers/list",
    "providers/save",
    "providers/delete",
    "providers/discover",
    "providers/test",
    "providers/oauthStart",
    "providers/oauthCancel",
    "providers/oauthLogout",
    "providers/oauthSave",
    "plugins/install",
    "plugins/update",
    "plugins/toggle",
    "plugins/toggleBundle",
    "plugins/remove",
    "plugins/waitForInstall",
    "plugins/cancelInstall",
    "plugins/inspect",
    "plugins/list",
    "plugins/bundles",
    "remote/pairComputer",
    "remote/connectComputer",
    "remote/accountConnect",
    "remote/disconnectComputer",
    "remote/forgetComputer",
    "remote/probe",
    "remote/gatewayPair",
    "remote/gatewayJoin",
    "remote/gatewayTunnel",
    "remote/gatewayStart",
    "remote/gatewayRelay",
    "remote/gatewayForget",
    "remote/gatewayCancel",
    "catalog/read",
    "dsh/http",
    "dsh/rpc",
    "mobile/switch",
    "mobile/uninstall",
    "mobile/installed",
    "mobile/beginSwitch",
    "mobile/cancelSwitch",
    "sessions",
    "plugins",
    "providers",
    "remote",
    "request",
];

const CLIENT: &[&str] = &[
    "device/local",
    "device/remote",
    "mode/classic",
    "mode/plugin",
    "ui/error",
    "app/check",
    "app/update",
    "app/download",
    "app/restart",
    "app/failed",
    "app/downloaded",
    "extension/error",
    "ui/exception",
    "plugin/activate",
    "plugin/dispose",
];

const TRANSPORTS: &[&str] = &[
    "local", "lan", "relay", "account", "iroh", "quick", "custom", "stop", "tunnel",
];

fn known_stage(stage: &str) -> bool {
    matches!(
        stage,
        "detect"
            | "tools"
            | "tools-node"
            | "tools-pnpm"
            | "metadata"
            | "download"
            | "verify"
            | "extract"
            | "glibc-extract"
            | "npm"
            | "npm-source"
            | "npm-download"
            | "npm-verify"
            | "npm-resolve"
            | "fallback"
            | "start"
            | "connect"
            | "plugins"
            | "workspace"
            | "sessions"
            | "stop"
            | "restart"
            | "done"
            | "rollback"
    )
}

// Do not record user-provided action names, arguments, host errors or event payloads.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Event {
    ClientStarted,
    Runtime(RuntimePhase),
    RuntimeExited {
        exit: Option<i32>,
    },
    Connection(bool),
    FollowFailed,
    TurnStarted,
    TurnFinished,
    TurnFailed,
    Retry,
    Client(String),
    Stage {
        update: bool,
        stage: String,
    },
    Transport {
        kind: String,
        platform: Option<String>,
    },
    Request {
        action: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        transport: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<String>,
        ok: bool,
        elapsed_ms: u64,
    },
    StartupFailed {
        stage: String,
        code: String,
    },
}

#[derive(Serialize, Deserialize)]
struct Record {
    at: u64,
    run: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    session: Option<u64>,
    event: Event,
}

pub(crate) struct Logs {
    dir: PathBuf,
    run: u64,
    salt: std::collections::hash_map::RandomState,
}

impl Event {
    // Check dynamic fields on both sides of the on-disk journal.
    fn allowed(&self) -> bool {
        match self {
            Self::StartupFailed { stage, code } => known_stage(stage) && known_code(code),
            Self::Stage { stage, .. } => known_stage(stage),
            Self::Client(name) => CLIENT.contains(&name.as_str()),
            Self::Transport { kind, platform } => {
                TRANSPORTS.contains(&kind.as_str())
                    && platform.as_deref().is_none_or(known_platform)
            }
            Self::Request {
                action,
                code,
                transport,
                ..
            } => {
                ACTIONS.contains(&action.as_str())
                    && code.as_deref().is_none_or(known_code)
                    && transport
                        .as_deref()
                        .is_none_or(|kind| TRANSPORTS.contains(&kind))
            }
            _ => true,
        }
    }
}

impl Logs {
    pub(crate) fn new(home: &Path) -> Self {
        Self {
            dir: home.join("dsh-nsh").join("logs"),
            run: uuid::Uuid::new_v4().as_u128() as u64 >> 12,
            salt: Default::default(),
        }
    }

    // App and TUI can share the same data directory. Skip a busy writer rather
    // than blocking startup, a conversation or the runtime status lock.
    fn lock(&self) -> Result<File> {
        fs::create_dir_all(&self.dir)?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(self.dir.join("events.lock"))?;
        fs2::FileExt::try_lock_exclusive(&lock)?;
        Ok(lock)
    }

    pub(crate) fn startup_failed(&self, stage: &str, error: &anyhow::Error) {
        self.record(Event::StartupFailed {
            stage: stage.into(),
            code: error_code(error).into(),
        });
    }

    pub(crate) fn record(&self, event: Event) {
        self.session_event(event, None);
    }

    fn session_event(&self, event: Event, session: Option<u64>) {
        if !event.allowed() {
            return;
        }
        // A read-only directory or full disk must never block the user action.
        let _ = self.append(Record {
            at: now_ms(),
            run: self.run,
            session,
            event,
        });
    }

    fn append(&self, record: Record) -> Result<()> {
        let _lock = self.lock()?;
        let path = self.dir.join("events.jsonl");
        let line = serde_json::to_string(&record)?;
        if let Ok(meta) = path.symlink_metadata() {
            anyhow::ensure!(meta.is_file(), "invalid log file");
            if meta.len() + line.len() as u64 + 1 > LIMIT {
                fs::rename(&path, self.dir.join("previous.jsonl"))?;
            }
        }
        let mut options = OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        writeln!(options.open(path)?, "{line}")?;
        Ok(())
    }

    fn session_key(&self, value: &str) -> u64 {
        use std::hash::BuildHasher;
        self.salt.hash_one(value) >> 12
    }

    pub(crate) fn request(&self, action: &str, params: &Value) -> Request {
        let name = ACTIONS.iter().copied().find(|a| *a == action);
        let category = match action.split('/').next() {
            Some("sessions") => "sessions",
            Some("plugins" | "extensions") => "plugins",
            Some("providers" | "account") => "providers",
            Some("remote" | "mobile") => "remote",
            _ => "request",
        };
        let transport = match action {
            "remote/gatewayTunnel" => params["mode"]
                .as_str()
                .filter(|kind| TRANSPORTS.contains(kind)),
            "remote/accountConnect" => Some("account"),
            "mobile/switch" if params["local"] == true => Some("local"),
            "mobile/switch" if params["membershipId"].is_string() => Some("account"),
            _ => None,
        };
        Request {
            action: name.unwrap_or(category),
            quiet: name.is_none()
                || matches!(
                    action,
                    "plugins/list"
                        | "plugins/bundles"
                        | "dsh/rpc"
                        | "catalog/read"
                        | "mobile/installed"
                        | "sessions/get"
                ),
            transport: transport.map(str::to_owned),
            started: std::time::Instant::now(),
            session: params["sessionId"]
                .as_str()
                .map(|sid| self.session_key(sid)),
        }
    }

    pub(crate) fn conversation(&self, sid: &str, event: &Value) {
        self.session_event(
            match event["type"].as_str() {
                Some("turn/start") => Event::TurnStarted,
                Some("turn/end") if event["data"]["reason"]["kind"] == "error" => Event::TurnFailed,
                Some("turn/end") => Event::TurnFinished,
                Some("llm/retry") => Event::Retry,
                _ => return,
            },
            Some(self.session_key(sid)),
        );
    }

    fn read(&self) -> Result<Vec<Record>> {
        let _lock = self.lock()?;
        let mut records = Vec::new();
        for name in ["previous.jsonl", "events.jsonl"] {
            let path = self.dir.join(name);
            let metadata = match path.symlink_metadata() {
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
                meta => meta?,
            };
            if !metadata.is_file() {
                continue;
            }
            let file = File::open(path)?.take(LIMIT);
            for line in BufReader::new(file).split(b'\n') {
                // Never copy raw bytes from disk. Rebuild only the known fields,
                // skipping damaged lines or a partial final write after a crash.
                if let Ok(record) = serde_json::from_slice::<Record>(&line?)
                    && record.event.allowed()
                {
                    records.push(record);
                }
            }
        }
        records.sort_by_key(|record| record.at);
        Ok(records)
    }
}

fn known_platform(name: &str) -> bool {
    matches!(
        name,
        "windows" | "win32" | "linux" | "macos" | "darwin" | "android" | "ios"
    )
}

pub(crate) struct Request {
    action: &'static str,
    quiet: bool,
    transport: Option<String>,
    started: std::time::Instant,
    session: Option<u64>,
}

impl Request {
    pub(crate) fn finish(self, logs: &Logs, result: &Result<Value>) {
        let code = match result {
            Err(error) => Some(error_code(error)),
            Ok(value)
                if value.get("ok") == Some(&Value::Bool(false)) || value["status"] == "failed" =>
            {
                Some("FAILED")
            }
            Ok(_) if self.quiet => return,
            Ok(_) => None,
        };
        let session = self.session.or_else(|| {
            if self.action != "sessions/create" {
                return None;
            }
            Some(logs.session_key(result.as_ref().ok()?["id"].as_str()?))
        });
        logs.session_event(
            Event::Request {
                action: self.action.into(),
                transport: self.transport,
                ok: code.is_none(),
                code: code.map(str::to_owned),
                elapsed_ms: self.started.elapsed().as_millis() as u64,
            },
            session,
        );
    }
}

impl RuntimeSupervisor {
    /// Native client only. Never accept a path or consult the active remote device.
    pub fn export_logs(&self, context: &Value, log_file: Option<&Path>) -> Result<Vec<u8>> {
        let status = self.status();
        let events = self.logs.read()?;
        let native = snapshot::native_logs(log_file);
        let metadata = json!({
            "exportedAt": now_ms(), "run": self.logs.run,
            "appVersion": snapshot::app_version(context), "build": context["build"].as_u64(),
            "serverVersion": crate::VERSION,
            "os": std::env::consts::OS, "arch": std::env::consts::ARCH,
            "phase": status.phase, "connected": status.connected, "safeMode": status.safe_mode,
            "dshVersion": status.dsh_version.as_deref().and_then(version).or_else(||snapshot::tool(context, "DSH")),
            "dshBaseline": crate::install::DSH_VERSION,
            "nodeVersion": snapshot::tool(context, "Node.js"),
            "pnpmVersion": snapshot::tool(context, "pnpm"),
            "npmVersion": snapshot::tool(context, "npm"),
            "plugins": snapshot::plugins(context),
            "nativeLogAvailable": native.is_some(),
        });
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("diagnostics.json", options)?;
        serde_json::to_writer_pretty(&mut zip, &metadata)?;
        zip.start_file("app.log", options)?;
        for record in events {
            serde_json::to_writer(&mut zip, &record)?;
            zip.write_all(b"\n")?;
        }
        if let Some(native) = native {
            zip.start_file("native.log", options)?;
            zip.write_all(native.as_bytes())?;
        }
        Ok(zip.finish()?.into_inner())
    }

    pub fn client_event(&self, name: String) {
        self.logs.record(Event::Client(name));
    }
}

impl Logs {
    pub(crate) fn transport(&self, kind: &str, platform: &str) {
        let platform = platform.to_ascii_lowercase();
        self.record(Event::Transport {
            kind: kind.into(),
            platform: known_platform(&platform).then_some(platform),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::DshNshService;

    #[tokio::test]
    async fn offline_export_records_failures_and_filters_native_logs_and_inventory() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let service = DshNshService::new(temp.path().into(), "private-profile".into(), 0)?;
        let runtime = &service.runtime;
        runtime.logs.startup_failed(
            "tools-node",
            &std::io::Error::from(std::io::ErrorKind::StorageFull).into(),
        );
        runtime.client_event("mode/classic".into());
        runtime.client_event("device/remote".into());
        runtime.logs.transport("iroh", "windows");
        for action in ["remote/pairComputer", "sessions/prompt", "providers/test"] {
            let result = service.dispatch(action, json!({"link":"private-link","sessionId":"private-id", "apiKey":"private-token"})).await;
            assert!(result.is_err(), "{action}");
        }
        let path = temp.path().join("app.log");
        fs::write(
            &path,
            "2027-01-02T16:18:07.000Z ERROR panic: thread panicked at private-path\n2027-01-02T16:18:07.200Z ERROR js: TypeError private-chat\nprivate-data",
        )?;
        let snapshot = json!({"tools":{"DSH":"0.4.0-rc.1", "Node.js":"v24.24.0", "pnpm":"10.30.0"},
            "remote":true, "online":false,"observedAt":now_ms(),
            "plugins":[{"id":"ds-bot/web-search", "package":"@example/sample", "version":"1.2.3+private", "enabled":true, "status":"active"}, {"id":"/private/path"}],
            "builtin":[{"id":"timeline","version":"0.1.0-alpha.5","enabled":true,"status":"active"}]});
        let bytes = runtime.export_logs(&snapshot, Some(&path))?;
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes))?;
        let mut contents = String::new();
        for name in ["diagnostics.json", "app.log", "native.log"] {
            zip.by_name(name)?.read_to_string(&mut contents)?;
        }
        for expected in [
            "last-confirmed-inventory",
            "timeline",
            "@example/sample",
            "ds-bot/web-search",
            "0.4.0-rc.1",
            "24.24.0",
            "10.30.0",
            "iroh",
            "remote/pairComputer",
            "sessions/prompt",
            "providers/test",
            "ENOSPC",
            "rust-panic PANIC",
            "javascript TYPE_ERROR",
        ] {
            assert!(contents.contains(expected), "{expected}");
        }
        assert!(!contents.contains("private"));
        assert!(snapshot::plugins(&Value::Null)["host"].is_null());
        Ok(())
    }

    #[tokio::test]
    async fn export_survives_restart_and_only_includes_typed_local_events() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let start = || DshNshService::new(temp.path().into(), "private-profile".into(), 0);
        let first = start()?;
        let logs = &first.runtime.logs;
        assert_eq!(
            version("v0.4.0-rc.1+private").as_deref(),
            Some("0.4.0-rc.1")
        );
        assert_eq!(version("1.2.3-private.123").as_deref(), Some("1.2.3"));
        logs.startup_failed(
            "tools-node",
            &std::io::Error::from(std::io::ErrorKind::StorageFull).into(),
        );
        logs.conversation(
            "private-id",
            &json!({"type":"user/message","data":{"content":"private-chat"}}),
        );
        logs.conversation("private-id", &json!({"type":"turn/end","data":{"reason":{"kind":"error","message":"private-error"}}}));
        assert!(
            first
                .dispatch("sessions/private-action", json!({"key":"private-secret"}))
                .await
                .is_err()
        );
        let path = logs.dir.join("events.jsonl");
        let mut file = fs::read(&path)?;
        writeln!(
            file,
            "{}",
            json!({"at":1,"run":1,"event":"retry","secret":"private-token"})
        )?;
        writeln!(file, "private garbage")?;
        writeln!(
            file,
            "{}",
            json!({"at":2,"run":2,"event":{"startup-failed":{"stage":"private-stage","code":"private-secret"}}})
        )?;
        file.resize(LIMIT as usize, b' ');
        fs::write(&path, file)?;
        fs::write(logs.dir.join("context.log"), "private-message")?;
        drop(first);
        let svc = start()?;
        let lock = svc.runtime.logs.lock()?;
        assert!(svc.runtime.export_logs(&Value::Null, None).is_err());
        drop(lock);
        let mut archive =
            zip::ZipArchive::new(Cursor::new(svc.runtime.export_logs(&Value::Null, None)?))?;
        assert_eq!(archive.len(), 2);
        let mut text = String::new();
        archive.by_name("app.log")?.read_to_string(&mut text)?;
        assert!(
            text.contains("sessions") && text.contains("turn-failed") && text.contains("retry")
        );
        assert_eq!(text.matches("client-started").count(), 2);
        assert!(text.contains("tools-node") && text.contains("ENOSPC"));
        archive
            .by_name("diagnostics.json")?
            .read_to_string(&mut text)?;
        assert!(
            !text.contains("private") && !text.contains(&temp.path().to_string_lossy().to_string())
        );
        Ok(())
    }
}

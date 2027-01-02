//! A bounded, device-local journal. Only typed events go to disk and into the ZIP.
use crate::{
    runtime::RuntimeSupervisor,
    types::{RuntimePhase, now_ms},
};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Cursor, Read, Write},
    path::{Path, PathBuf},
};
use zip::{ZipWriter, write::SimpleFileOptions};

const LIMIT: u64 = 256 * 1024;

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
    "FAILED"
}

// Do not record user-provided action names, arguments, host errors or event payloads.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Event {
    ClientStarted,
    Runtime(RuntimePhase),
    RuntimeExited,
    Connection(bool),
    FollowFailed,
    TurnStarted,
    TurnFinished,
    TurnFailed,
    Retry,
    RequestFailed,
    SessionFailed,
    PluginFailed,
    ProviderFailed,
    RemoteFailed,
    StartupFailed { stage: String, code: String },
}

#[derive(Serialize, Deserialize)]
struct Record {
    at: u64,
    event: Event,
}

pub(crate) struct Logs {
    dir: PathBuf,
}

impl Event {
    // Re-check the two dynamic fields on both sides of the on-disk journal.
    fn allowed(&self) -> bool {
        let Self::StartupFailed { stage, code } = self else {
            return true;
        };
        matches!(
            stage.as_str(),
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
        ) && (crate::install::npm_code(code).is_some()
            || matches!(
                code.as_str(),
                "NPM_UNAVAILABLE" | "VERSION_MISMATCH" | "FAILED" | "IO"
            ))
    }
}

impl Logs {
    pub(crate) fn new(home: &Path) -> Self {
        Self {
            dir: home.join("dsh-nsh").join("logs"),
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
        if !event.allowed() {
            return;
        }
        // A read-only directory or full disk must never block the user action.
        let _ = self.append(Record {
            at: now_ms(),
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

    pub(crate) fn failure(&self, action: &str) {
        self.record(match action.split('/').next().unwrap_or_default() {
            "sessions" => Event::SessionFailed,
            "plugins" | "extensions" => Event::PluginFailed,
            "providers" | "account" => Event::ProviderFailed,
            "mobile" | "remote" => Event::RemoteFailed,
            _ => Event::RequestFailed,
        });
    }

    pub(crate) fn conversation(&self, event: &serde_json::Value) {
        self.record(match event["type"].as_str() {
            Some("turn/start") => Event::TurnStarted,
            Some("turn/end") if event["data"]["reason"]["kind"] == "error" => Event::TurnFailed,
            Some("turn/end") => Event::TurnFinished,
            Some("llm/retry") => Event::Retry,
            _ => return,
        });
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
        Ok(records)
    }
}

impl RuntimeSupervisor {
    /// Native client only. Never accept a path or consult the active remote device.
    pub fn export_logs(&self) -> Result<Vec<u8>> {
        let status = self.status();
        let events = self.logs.read()?;
        let metadata = json!({
            "exportedAt": now_ms(), "appVersion": crate::VERSION,
            "os": std::env::consts::OS, "arch": std::env::consts::ARCH,
            "phase": status.phase, "connected": status.connected, "safeMode": status.safe_mode,
            "dshVersion": status.dsh_version.as_deref().and_then(version),
            "dshBaseline": crate::install::DSH_VERSION,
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
        Ok(zip.finish()?.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::DshNshService;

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
        logs.conversation(&json!({"type":"user/message","data":{"content":"private-chat"}}));
        logs.conversation(&json!({"type":"turn/end","data":{"reason":{"kind":"error","message":"private-error"}}}));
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
            json!({"at":1,"event":"retry","secret":"private-token"})
        )?;
        writeln!(file, "private garbage")?;
        writeln!(
            file,
            "{}",
            json!({"at":2,"event":{"startup-failed":{"stage":"private-stage","code":"private-secret"}}})
        )?;
        file.resize(LIMIT as usize, b' ');
        fs::write(&path, file)?;
        fs::write(logs.dir.join("context.log"), "private-message")?;
        drop(first);
        let svc = start()?;
        let lock = svc.runtime.logs.lock()?;
        assert!(svc.runtime.export_logs().is_err());
        drop(lock);
        let mut archive = zip::ZipArchive::new(Cursor::new(svc.runtime.export_logs()?))?;
        assert_eq!(archive.len(), 2);
        let mut text = String::new();
        archive.by_name("app.log")?.read_to_string(&mut text)?;
        assert!(
            text.contains("session-failed")
                && text.contains("turn-failed")
                && text.contains("retry")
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

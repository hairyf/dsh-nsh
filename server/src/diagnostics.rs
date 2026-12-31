//! One bounded log directory per native runtime. Keep opt-in content in a
//! separate file so a later standard export cannot include it by accident.
use crate::{remote::redact, store::write_atomic, transcript::human_prompt, types::now_ms};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

const LIMIT: u64 = 1024 * 1024;
const LOG: &str = "app.log";
const SENSITIVE: &str = "context.log";
const CRASHES: &str = "crashes.log";

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
mod exit;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, Default, PartialEq, PartialOrd)]
#[serde(rename_all = "lowercase")]
enum Level {
    Trace,
    #[default]
    Debug,
    Info,
    Warn,
    Error,
}

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Logging {
    level: Level,
    include_sensitive: bool,
}

pub(crate) struct Logs {
    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    _marker: Option<exit::Marker>,
    pub dir: PathBuf,
    settings: PathBuf,
    writer: Mutex<()>,
}

impl Logs {
    pub(crate) fn start(home: &Path) -> Self {
        let root = home.join("dsh-nsh");
        let settings = root.join("logging.json");
        let dir = root
            .join("logs")
            .join(format!("{}-{}", now_ms(), uuid::Uuid::new_v4().simple()));
        // Logging may be unavailable (read-only filesystem); don't block startup.
        let _ = fs::create_dir_all(&dir);
        let logs = Self {
            #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
            _marker: exit::Marker::start(&dir).ok(),
            dir,
            writer: Mutex::new(()),
            settings,
        };
        logs.record(Level::Info, "client started");
        logs
    }

    // The TUI and App can run in different processes with a common DSH_HOME.
    // Only hold a cross-process lock while editing or handling private data.
    fn config_lock(&self) -> Result<File> {
        crate::store::lock_for_write(&self.settings.with_extension("lock"))
    }

    fn config(&self) -> Result<Logging> {
        match fs::read(&self.settings) {
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Logging::default()),
            result => Ok(serde_json::from_slice(&result?)?),
        }
    }

    fn append(&self, file: &str, text: &str) -> Result<()> {
        let _guard = self.writer.lock().unwrap();
        let path = self.dir.join(file);
        let mut options = OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let mut out = options.open(&path)?;
        if out.metadata()?.len() + text.len() as u64 > LIMIT {
            drop(out);
            fs::rename(&path, path.with_extension("log.1"))?;
            out = options.open(path)?;
        }
        writeln!(out, "{text}")?;
        Ok(())
    }

    fn record(&self, level: Level, event: &str) {
        if self.config().is_ok_and(|config| level >= config.level) {
            let _ = self.append(LOG, &format!("{} {level:?} {event}", now_ms()));
        }
    }

    pub(crate) fn rpc(&self, action: &str, ok: bool) {
        // Neither parameters nor exception messages belong in the standard log.
        let level = match action {
            _ if !ok => Level::Error,
            "runtime/status" | "sessions/get" | "terminal/read" | "dsh/streamPoll" => Level::Trace,
            "runtime/ensure"
            | "runtime/stop"
            | "runtime/loggingUpdate"
            | "runtime/loggingExport" => Level::Info,
            _ => Level::Debug,
        };
        let action = if action.len() < 60
            && action
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'/')
        {
            action
        } else {
            "unknown"
        };
        self.record(level, action);
    }

    pub(crate) fn conversation(&self, event: &Value) {
        let data = &event["data"];
        let kind = event["type"].as_str().unwrap_or_default();
        match kind {
            "llm/retry" => return self.record(Level::Warn, kind),
            "turn/end" if data["reason"]["kind"] == "error" => {
                return self.record(Level::Error, "turn failed");
            }
            "turn/start" | "turn/end" => return self.record(Level::Info, kind),
            "user/message" | "assistant/message" | "tool/call" | "tool/result" => (),
            _ => return,
        }
        let Ok(_lock) = self.config_lock() else {
            return;
        };
        if !self
            .config()
            .is_ok_and(|config| config.include_sensitive && config.level <= Level::Info)
        {
            return;
        }
        let message = data.get("message").unwrap_or(data);
        let mut content = match kind {
            "user/message" if human_prompt(data).is_none() => return,
            "tool/call" => {
                json!({"name":data["name"],"args":data.get("arguments").or(data.get("args")).or(data.get("input"))})
            }
            _ => match &message["content"] {
                Value::Array(parts) => Value::Array(
                    parts
                        .iter()
                        .filter(|part| part["type"] == "text")
                        .map(|part| part["text"].clone())
                        .collect(),
                ),
                Value::String(text) => Value::String(text.clone()),
                _ => return,
            },
        };
        redact::scrub(&mut content, true);
        let _ = self.append(SENSITIVE, &format!("{} Info {kind} {content}", now_ms()));
    }

    pub(crate) fn crash(&self, stage: &str, reason: &str) {
        let report = json!({"at":now_ms(), "stage":stage, "reason":reason});
        let _ = self.append(CRASHES, &report.to_string());
        let _ = self.append(LOG, &format!("{} Error {stage} {reason}", now_ms()));
    }

    fn sessions(&self) -> Result<Vec<PathBuf>> {
        let mut dirs = Vec::new();
        for entry in fs::read_dir(self.dir.parent().unwrap())? {
            let entry = entry?;
            let name = entry.file_name();
            let valid = name
                .to_str()
                .and_then(|name| name.split_once('-'))
                .is_some_and(|(ms, id)| {
                    ms.parse::<u64>().is_ok()
                        && id.len() == 32
                        && id.bytes().all(|c| c.is_ascii_hexdigit())
                });
            if valid && entry.file_type()?.is_dir() && entry.path() != self.dir {
                dirs.push(entry.path());
            }
        }
        dirs.sort_unstable_by(|a, b| b.cmp(a));
        dirs.insert(0, self.dir.clone());
        Ok(dirs)
    }

    pub(crate) fn update(&self, patch: Value) -> Result<()> {
        let _guard = self.config_lock()?;
        let mut next = serde_json::to_value(self.config()?)?;
        next.as_object_mut()
            .unwrap()
            .extend(patch.as_object().context("logging/invalid")?.clone());
        let next: Logging = serde_json::from_value(next)?;
        write_atomic(&self.settings, &serde_json::to_vec(&next)?, true)?;
        Ok(())
    }

    fn files(include_sensitive: bool) -> impl Iterator<Item = &'static str> {
        [LOG, CRASHES, SENSITIVE]
            .into_iter()
            .filter(move |name| *name != SENSITIVE || include_sensitive)
    }

    pub(crate) fn info(&self, recovery: Option<Value>) -> Result<Value> {
        fs::create_dir_all(&self.dir)?;
        let config = self.config()?;
        let mut crashes = vec![];
        for dir in self.sessions()?.into_iter().take(30) {
            #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
            if dir != self.dir
                && let Some(exit) = exit::unexpected(&dir)
            {
                crashes.push(exit);
            }
            if let Some(bytes) = read_tail(&dir.join(CRASHES), 8192)? {
                for line in String::from_utf8_lossy(&bytes).lines().rev() {
                    if let Ok(mut crash @ Value::Object(_)) = serde_json::from_str(line) {
                        crash["dir"] = json!(dir);
                        crashes.push(crash);
                    }
                }
            }
            if crashes.len() >= 10 {
                break;
            }
        }
        crashes.truncate(10);
        let files = Self::files(config.include_sensitive)
            .filter(|file| self.dir.join(file).is_file())
            .collect::<Vec<_>>();
        Ok(
            json!({"level":config.level,"includeSensitive":config.include_sensitive,"dir":self.dir,"files":files,"crashes":crashes,"recovery":recovery}),
        )
    }

    pub(crate) fn read(&self, name: &str) -> Result<String> {
        let _guard = self.config_lock()?;
        let config = self.config()?;
        ensure!(
            Self::files(config.include_sensitive).any(|file| file == name),
            "logging/invalid-file"
        );
        let bytes = read_tail(&self.dir.join(name), 16 * 1024)?.context("logging/missing-file")?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    pub(crate) fn export(&self, sensitive: bool, metadata: Value) -> Result<PathBuf> {
        let config = self.config()?;
        ensure!(
            config.include_sensitive == sensitive,
            "logging/confirm-again"
        );
        let path = self.dir.join(format!(
            "dsh-nsh-diagnostics-{}-{}.zip",
            now_ms(),
            uuid::Uuid::new_v4().simple()
        ));
        let mut temp = tempfile::NamedTempFile::new_in(&self.dir)?;
        let mut zip = zip::ZipWriter::new(temp.as_file_mut());
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("diagnostics.json", options)?;
        serde_json::to_writer_pretty(&mut zip, &metadata)?;
        for dir in self.sessions()?.into_iter().take(3) {
            let id = dir.file_name().unwrap().to_string_lossy();
            for name in Self::files(sensitive) {
                if let Some(bytes) = read_tail(&dir.join(name), LIMIT)? {
                    zip.start_file(format!("sessions/{id}/{name}"), options)?;
                    zip.write_all(&bytes)?;
                }
            }
        }
        zip.finish()?;
        let _guard = self.config_lock()?;
        ensure!(
            self.config()?.include_sensitive == sensitive,
            "logging/confirm-again"
        );
        temp.persist_noclobber(&path)?;
        Ok(path)
    }
}

fn read_tail(path: &Path, limit: u64) -> Result<Option<Vec<u8>>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.is_file() => return Ok(None),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(err.into()),
        _ => (),
    }
    let mut file = File::open(path)?;
    let offset = file.metadata()?.len().saturating_sub(limit);
    file.seek(SeekFrom::Start(offset))?;
    let mut bytes = Vec::new();
    file.take(limit).read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

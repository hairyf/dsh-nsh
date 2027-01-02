use super::*;
use std::fmt::Write as _;

pub(super) fn app_version(context: &Value) -> Option<String> {
    let manifest: Value = serde_json::from_str(include_str!("../../../nsh.json")).ok()?;
    context["appVersion"]
        .as_str()
        .and_then(version)
        .or_else(|| version(manifest["version"].as_str()?))
}

pub(super) fn tool(context: &Value, name: &str) -> Option<String> {
    version(context["tools"][name].as_str()?)
}

// A package name or component id can originate in an untrusted local profile.
fn identifier(name: &str) -> bool {
    let segment = |s: &str| {
        !s.is_empty()
            && s.len() <= 128
            && s.as_bytes()[0].is_ascii_alphanumeric()
            && s.bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
    };
    match name.strip_prefix('@') {
        Some(scoped) => scoped
            .split_once('/')
            .is_some_and(|(scope, package)| segment(scope) && segment(package)),
        None => {
            segment(name)
                || name
                    .split_once('/')
                    .is_some_and(|(plugin, row)| segment(plugin) && segment(row))
        }
    }
}

fn inventory(rows: &Value) -> Option<Vec<Value>> {
    Some(rows.as_array()?.iter().take(2048).filter_map(|item| {
        let id = item["id"].as_str().filter(|name| identifier(name))?;
        let status = item["status"].as_str().filter(|phase| matches!(*phase,
            "active" | "failed" | "pending" | "loading" | "unloading" | "running" | "disabled" | "stopped" | "inactive" | "disposed" | "error"));
        Some(json!({ "id": id, "package": item["package"].as_str().filter(|name| identifier(name)),
            "version": item["version"].as_str().and_then(version), "enabled": item["enabled"].as_bool(),
            "status": status.unwrap_or("unknown") }))
    }).collect())
}

pub(super) fn plugins(context: &Value) -> Value {
    let host = inventory(&context["plugins"]);
    let available = host.is_some();
    let source = match (available, context["online"].as_bool()) {
        (false, _) => "unavailable",
        (true, Some(true)) => "host-inventory",
        _ => "last-confirmed-inventory",
    };
    json!({"source":source,"scope": if context["remote"] == true {"paired"} else {"local"},
        "observedAt":context["observedAt"].as_u64(), "host":host,
        "builtin":inventory(&context["builtin"]), "builtinSource":"client-runtime"})
}

// The desktop NSH logger also records Rust panics and JavaScript exceptions.
// Keep fixed categories and timestamps only; stack frames and messages can hold secrets.
pub(super) fn native_logs(path: Option<&Path>) -> Option<String> {
    let path = path?;
    if path.file_name()? != "app.log" {
        return None;
    }
    let mut output = String::new();
    let mut available = false;
    for file in [path.with_file_name("app.1.log"), path.to_owned()] {
        if !file.symlink_metadata().is_ok_and(|meta| meta.is_file()) {
            continue;
        }
        let Ok(mut file) = File::open(file) else {
            continue;
        };
        let start = file.metadata().ok()?.len().saturating_sub(LIMIT);
        file.seek(SeekFrom::Start(start)).ok()?;
        available = true;
        for bytes in BufReader::new(file.take(LIMIT))
            .split(b'\n')
            .map_while(Result::ok)
        {
            let Ok(line) = std::str::from_utf8(&bytes) else {
                continue;
            };
            let Some((timestamp, rest)) = line.split_once(' ') else {
                continue;
            };
            if timestamp.len() != 24
                || !timestamp
                    .bytes()
                    .zip(b"0000-00-00T00:00:00.000Z")
                    .all(|(c, expected)| {
                        if *expected == b'0' {
                            c.is_ascii_digit()
                        } else {
                            c == *expected
                        }
                    })
            {
                continue;
            }
            let Some((level, rest)) = rest.split_once(' ') else {
                continue;
            };
            if !matches!(level, "WARN" | "ERROR") {
                continue;
            }
            let Some((target, message)) = rest.trim_start().split_once(": ") else {
                continue;
            };
            let source = match target {
                "panic" => "rust-panic",
                "js" => "javascript",
                _ if target.starts_with("nsh") => "nsh",
                _ => "native",
            };
            let reason = if message.contains("a signal was written in an effect") {
                "SIGNAL_EFFECT"
            } else if message.contains("LastOpenPath") {
                "LAST_OPEN_PATH"
            } else if message.contains("TypeError") {
                "TYPE_ERROR"
            } else if message.contains("ReferenceError") {
                "REFERENCE_ERROR"
            } else if message.contains("panicked") {
                "PANIC"
            } else {
                classify(message)
            };
            let _ = writeln!(output, "{timestamp} {level} {source} {reason}");
        }
    }
    available.then_some(output)
}

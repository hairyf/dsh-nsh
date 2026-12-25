use crate::types::{AgentBackendInfo, McpServerEntry};
use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub fn builtin_backends() -> Vec<AgentBackendInfo> {
    vec![
        backend_spec(
            "dsh",
            "DeepSeek Harness",
            "dsh",
            "dsh",
            &[],
            Some("deepseek-reasoner"),
            Some("workspace-write"),
            Some("high"),
            &[
                "streaming",
                "tools",
                "approvals",
                "questions",
                "models",
                "effort",
                "permissions",
                "presets",
                "timeline",
                "goals",
                "schedules",
                "subagents",
                "teams",
                "mcp",
                "skills",
                "plugins",
                "terminal",
                "worktree",
                "forge",
                "rewind",
                "fork",
            ],
        ),
        backend_spec(
            "claude",
            "Claude Code",
            "claude",
            "claude",
            &["-p", "--output-format", "stream-json"],
            Some("claude-sonnet-4-5"),
            Some("default"),
            Some("high"),
            &[
                "streaming",
                "tools",
                "approvals",
                "models",
                "effort",
                "channels",
                "mcp",
                "skills",
                "subagents",
                "rewind",
                "compact",
            ],
        ),
        backend_spec(
            "codex",
            "Codex",
            "codex",
            "codex",
            &["exec", "--json"],
            Some("gpt-5.4"),
            Some("workspace-write"),
            Some("high"),
            &[
                "streaming",
                "tools",
                "approvals",
                "models",
                "effort",
                "permissions",
                "mcp",
                "skills",
                "compact",
            ],
        ),
        backend_spec(
            "acp:opencode",
            "OpenCode",
            "acp",
            "opencode",
            &["acp"],
            None,
            Some("default"),
            None,
            &["streaming", "tools", "models", "acp"],
        ),
        backend_spec(
            "acp:qwen",
            "Qwen Code",
            "acp",
            "qwen",
            &["--acp"],
            None,
            Some("default"),
            None,
            &["streaming", "tools", "models", "acp"],
        ),
        backend_spec(
            "acp:goose",
            "Goose",
            "acp",
            "goose",
            &["acp"],
            None,
            Some("default"),
            None,
            &["streaming", "tools", "models", "acp"],
        ),
        backend_spec(
            "acp:pi",
            "Pi",
            "acp",
            "pi",
            &["--mode", "acp"],
            None,
            Some("default"),
            None,
            &["streaming", "tools", "models", "acp"],
        ),
    ]
}

#[allow(clippy::too_many_arguments)]
fn backend_spec(
    id: &str,
    name: &str,
    kind: &str,
    command: &str,
    args: &[&str],
    default_model: Option<&str>,
    default_mode: Option<&str>,
    default_effort: Option<&str>,
    caps: &[&str],
) -> AgentBackendInfo {
    AgentBackendInfo {
        id: id.to_owned(),
        name: name.to_owned(),
        kind: kind.to_owned(),
        command: command.to_owned(),
        args: args.iter().map(|s| (*s).to_owned()).collect(),
        installed: false,
        version: None,
        resolved_path: None,
        auth_status: "unknown".to_owned(),
        default_model: default_model.map(str::to_owned),
        default_mode: default_mode.map(str::to_owned),
        default_effort: default_effort.map(str::to_owned),
        capabilities: caps.iter().map(|s| (*s).to_owned()).collect(),
        custom: false,
    }
}

pub fn scan_backends(
    custom: &[AgentBackendInfo],
    overrides: &BTreeMap<String, String>,
    dsh_home: &Path,
) -> Vec<AgentBackendInfo> {
    let mut list = builtin_backends();
    list.extend(custom.iter().cloned());

    for item in &mut list {
        if item.id == "dsh" {
            if let Some(found) = crate::install::detect_dsh(dsh_home) {
                item.installed = true;
                item.resolved_path = Some(found.path);
                item.version = found.version;
                item.auth_status = "ready".to_owned();
            } else {
                item.auth_status = "auto-download".to_owned();
            }
            continue;
        }
        let target_cmd = overrides
            .get(&item.id)
            .cloned()
            .unwrap_or_else(|| item.command.clone());
        let resolved = if Path::new(&target_cmd).exists() {
            Some(PathBuf::from(&target_cmd))
        } else {
            which::which(&target_cmd).ok()
        };
        if let Some(path) = resolved {
            item.installed = true;
            item.resolved_path = Some(path.to_string_lossy().into_owned());
            item.auth_status = "installed".to_owned();
        } else {
            item.installed = false;
            item.resolved_path = None;
            item.auth_status = "not-installed".to_owned();
        }
    }
    list
}

pub fn run_acp_single_turn(
    command: &str,
    args: &[String],
    cwd: &Path,
    prompt: &str,
    extra_env: &BTreeMap<String, String>,
) -> Result<String> {
    let mut cmd = Command::new(command);
    cmd.args(args)
        .current_dir(cwd)
        .envs(extra_env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .with_context(|| format!("failed to start ACP agent `{command}`"))?;
    let mut stdin = child.stdin.take().ok_or_else(|| anyhow!("missing ACP stdin"))?;
    let stdout = child.stdout.take().ok_or_else(|| anyhow!("missing ACP stdout"))?;
    let mut reader = BufReader::new(stdout);

    send_jsonrpc(
        &mut stdin,
        1,
        "initialize",
        json!({
            "protocolVersion": 1,
            "clientInfo": { "name": "dsh-nsh", "version": crate::VERSION }
        }),
    )?;
    let _ = read_jsonrpc_until_id(&mut reader, 1)?;

    send_jsonrpc(
        &mut stdin,
        2,
        "session/new",
        json!({ "cwd": cwd.to_string_lossy(), "mcpServers": [] }),
    )?;
    let sess_resp = read_jsonrpc_until_id(&mut reader, 2)?;
    let session_id = sess_resp
        .pointer("/result/sessionId")
        .and_then(Value::as_str)
        .unwrap_or("default")
        .to_owned();

    send_jsonrpc(
        &mut stdin,
        3,
        "session/prompt",
        json!({
            "sessionId": session_id,
            "prompt": [{ "type": "text", "text": prompt }]
        }),
    )?;

    let mut output = String::new();
    let mut line = String::new();
    loop {
        line.clear();
        let n = reader.read_line(&mut line)?;
        if n == 0 {
            break;
        }
        let Ok(msg) = serde_json::from_str::<Value>(line.trim()) else {
            continue;
        };
        if msg.get("method").and_then(Value::as_str) == Some("session/update")
            && let Some(text) = msg
                .pointer("/params/update/content/text")
                .or_else(|| msg.pointer("/params/update/text"))
                .and_then(Value::as_str)
        {
            output.push_str(text);
        }
        if msg.get("id").and_then(Value::as_u64) == Some(3) {
            if output.is_empty()
                && let Some(text) = msg.pointer("/result/text").and_then(Value::as_str)
            {
                output.push_str(text);
            }
            break;
        }
    }

    let _ = child.kill();
    let _ = child.wait();
    Ok(output)
}

fn send_jsonrpc(stdin: &mut impl Write, id: u64, method: &str, params: Value) -> Result<()> {
    let req = json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": params
    });
    writeln!(stdin, "{req}")?;
    stdin.flush()?;
    Ok(())
}

fn read_jsonrpc_until_id(reader: &mut impl BufRead, expected_id: u64) -> Result<Value> {
    let mut line = String::new();
    loop {
        line.clear();
        let n = reader.read_line(&mut line)?;
        if n == 0 {
            bail!("ACP process closed stdout before responding to id {expected_id}");
        }
        let Ok(msg) = serde_json::from_str::<Value>(line.trim()) else {
            continue;
        };
        if msg.get("id").and_then(Value::as_u64) == Some(expected_id) {
            if let Some(err) = msg.get("error") {
                bail!("ACP JSON-RPC error: {err}");
            }
            return Ok(msg);
        }
    }
}

pub fn list_instruction_files(cwd: &Path) -> Vec<(String, String, bool)> {
    let candidates = [
        ("AGENTS.md", cwd.join("AGENTS.md")),
        ("CLAUDE.md", cwd.join("CLAUDE.md")),
    ];
    candidates
        .into_iter()
        .map(|(label, path)| {
            let exists = path.exists();
            (label.to_owned(), path.to_string_lossy().into_owned(), exists)
        })
        .collect()
}

pub fn read_instruction_file(cwd: &Path, filename: &str) -> Result<String> {
    validate_instruction_name(filename)?;
    let path = cwd.join(filename);
    if !path.exists() {
        return Ok(String::new());
    }
    Ok(fs::read_to_string(path)?)
}

pub fn write_instruction_file(cwd: &Path, filename: &str, content: &str) -> Result<()> {
    validate_instruction_name(filename)?;
    let path = cwd.join(filename);
    crate::store::write_atomic(&path, content.as_bytes(), false)
}

fn validate_instruction_name(name: &str) -> Result<()> {
    match name {
        "AGENTS.md" | "CLAUDE.md" => Ok(()),
        other => bail!("unsupported instruction file: {other}"),
    }
}

pub fn scan_external_mcp_imports() -> Vec<McpServerEntry> {
    let mut found = Vec::new();
    let Some(home) = dirs::home_dir() else {
        return found;
    };

    let claude_paths = [home.join(".claude.json"), home.join(".claude").join("settings.json")];
    for p in claude_paths {
        if let Ok(raw) = fs::read_to_string(&p)
            && let Ok(val) = serde_json::from_str::<Value>(&raw)
            && let Some(servers) = val.get("mcpServers").and_then(Value::as_object)
        {
            for (name, cfg) in servers {
                let command = cfg
                    .get("command")
                    .or_else(|| cfg.get("url"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned();
                let transport = if cfg.get("url").is_some() { "http" } else { "stdio" };
                let args = cfg
                    .get("args")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(Value::as_str)
                            .map(str::to_owned)
                            .collect()
                    })
                    .unwrap_or_default();
                found.push(McpServerEntry {
                    name: name.clone(),
                    transport: transport.to_owned(),
                    command_or_url: command,
                    args,
                    enabled: true,
                    status: "imported".to_owned(),
                    tools: Vec::new(),
                    source: "claude-code".to_owned(),
                });
            }
        }
    }

    let codex_cfg = home.join(".codex").join("config.toml");
    if let Ok(raw) = fs::read_to_string(&codex_cfg) {
        let mut current: Option<String> = None;
        for line in raw.lines() {
            let trimmed = line.trim();
            if let Some(rest) = trimmed
                .strip_prefix("[mcp_servers.")
                .and_then(|s| s.strip_suffix(']'))
            {
                current = Some(rest.trim_matches('"').to_owned());
            } else if let Some(srv) = current.as_ref()
                && let Some(cmd_raw) = trimmed.strip_prefix("command")
                && let Some((_, rhs)) = cmd_raw.split_once('=')
            {
                found.push(McpServerEntry {
                    name: srv.clone(),
                    transport: "stdio".to_owned(),
                    command_or_url: rhs.trim().trim_matches('"').to_owned(),
                    args: Vec::new(),
                    enabled: true,
                    status: "imported".to_owned(),
                    tools: Vec::new(),
                    source: "codex".to_owned(),
                });
                current = None;
            }
        }
    }

    found
}

pub fn build_handoff_bundle(
    source_backend: &str,
    target_backend: &str,
    session_title: &str,
    recent_messages: &[(String, String)],
    changed_files: &[String],
    goal: &str,
) -> String {
    let mut out = format!(
        "# Agent Handoff ({source_backend} -> {target_backend})\n\n## Session\n{session_title}\n\n"
    );
    if !goal.trim().is_empty() {
        out.push_str(&format!("## Active Goal\n{goal}\n\n"));
    }
    if !changed_files.is_empty() {
        out.push_str("## Modified Files\n");
        for f in changed_files {
            out.push_str(&format!("- `{f}`\n"));
        }
        out.push('\n');
    }
    out.push_str("## Recent Context\n");
    for (role, text) in recent_messages.iter().rev().take(6).rev() {
        let snippet: String = text.chars().take(400).collect();
        out.push_str(&format!("### {role}\n{snippet}\n\n"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn scans_builtin_and_custom_backends() {
        let dir = tempdir().unwrap();
        let custom = vec![AgentBackendInfo {
            id: "acp:custom-1".to_owned(),
            name: "Custom ACP".to_owned(),
            kind: "acp".to_owned(),
            command: "nonexistent-binary-xyz".to_owned(),
            args: vec![],
            installed: false,
            version: None,
            resolved_path: None,
            auth_status: "unknown".to_owned(),
            default_model: None,
            default_mode: None,
            default_effort: None,
            capabilities: vec!["acp".to_owned()],
            custom: true,
        }];
        let list = scan_backends(&custom, &BTreeMap::new(), dir.path());
        assert!(list.iter().any(|b| b.id == "dsh"));
        assert!(list.iter().any(|b| b.id == "claude"));
        assert!(list.iter().any(|b| b.id == "codex"));
        assert!(!list.iter().any(|b| b.id.contains("gemini")));
        assert!(list.iter().any(|b| b.id == "acp:custom-1" && !b.installed));
    }

    #[test]
    fn reads_and_writes_instruction_files_safely() {
        let dir = tempdir().unwrap();
        write_instruction_file(dir.path(), "AGENTS.md", "# Rules\nBe concise.").unwrap();
        assert_eq!(
            read_instruction_file(dir.path(), "AGENTS.md").unwrap(),
            "# Rules\nBe concise."
        );
        assert!(write_instruction_file(dir.path(), "../evil.md", "nope").is_err());
    }
}

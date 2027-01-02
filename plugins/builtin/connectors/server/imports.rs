use crate::types::McpServerEntry;
use serde_json::Value;
use std::fs;

pub fn scan_external_mcp_imports() -> Vec<McpServerEntry> {
    let mut found = Vec::new();
    let Some(home) = dirs::home_dir() else {
        return found;
    };

    let claude_paths = [
        home.join(".claude.json"),
        home.join(".claude").join("settings.json"),
    ];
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
                let transport = if cfg.get("url").is_some() {
                    "http"
                } else {
                    "stdio"
                };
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

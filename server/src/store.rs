use crate::types::{
    AgentBackendInfo, AppSettings, ChannelProtocol, McpServerEntry, ModelChannel,
    PairedComputer, PluginEntry, RemoteHost, ScheduleRecord, SessionFolder, SessionSummary,
    WorkspaceRecord,
};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersistedState {
    pub settings: AppSettings,
    pub workspaces: Vec<WorkspaceRecord>,
    pub folders: Vec<SessionFolder>,
    pub pinned_sessions: BTreeSet<String>,
    pub archived_sessions: BTreeSet<String>,
    pub session_titles: BTreeMap<String, String>,
    pub recent_models: Vec<String>,
    pub drafts: BTreeMap<String, String>,
    #[serde(default)]
    pub owed_setups: BTreeMap<String, OwedSetup>,
    #[serde(default)]
    pub side_session_ids: BTreeSet<String>,
    pub custom_backends: Vec<AgentBackendInfo>,
    pub backend_path_overrides: BTreeMap<String, String>,
    pub channels: Vec<ModelChannel>,
    pub agent_channel_routes: BTreeMap<String, String>,
    pub remote_hosts: Vec<RemoteHost>,
    #[serde(default)]
    pub paired_computers: Vec<PairedComputer>,
    pub schedules: Vec<ScheduleRecord>,
    pub mcp_servers: Vec<McpServerEntry>,
    pub plugins: Vec<PluginEntry>,
    pub local_sessions: Vec<SessionSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct OwedSetup {
    pub preset: Option<String>,
    pub permission: Option<String>,
    pub model: Option<ModelPick>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelPick {
    pub provider: String,
    pub model: String,
    pub reasoning_effort: Option<String>,
}

pub struct StateStore {
    root: PathBuf,
}

impl StateStore {
    pub fn new(dsh_home: &Path) -> Self {
        Self {
            root: dsh_home.join("dsh-nsh"),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn state_path(&self) -> PathBuf {
        self.root.join("state.json")
    }

    pub fn secrets_path(&self) -> PathBuf {
        self.root.join("secrets.json")
    }

    pub fn backups_dir(&self) -> PathBuf {
        self.root.join("backups")
    }

    pub fn load(&self) -> Result<PersistedState> {
        let path = self.state_path();
        if !path.exists() {
            return Ok(default_seeded_state());
        }
        let raw = fs::read_to_string(&path)
            .with_context(|| format!("failed to read {}", path.display()))?;
        let mut parsed: PersistedState = serde_json::from_str(&raw)
            .with_context(|| format!("failed to parse {}", path.display()))?;
        if let Ok(secrets) = self.load_secrets() {
            for ch in &mut parsed.channels {
                if let Some(secret) = secrets.get(&ch.id) {
                    ch.api_key = Some(secret.clone());
                    ch.api_key_masked = mask_secret(secret);
                }
            }
        }
        Ok(parsed)
    }

    pub fn save(&self, state: &PersistedState) -> Result<()> {
        fs::create_dir_all(&self.root)?;
        let mut secrets = self.load_secrets().unwrap_or_default();
        let mut clean = state.clone();
        for ch in &mut clean.channels {
            if let Some(key) = ch.api_key.take()
                && !key.is_empty()
            {
                ch.api_key_masked = mask_secret(&key);
                secrets.insert(ch.id.clone(), key);
            }
        }
        self.save_secrets(&secrets)?;
        let bytes = serde_json::to_vec_pretty(&clean)?;
        write_atomic(&self.state_path(), &bytes, false)
    }

    pub fn load_secrets(&self) -> Result<BTreeMap<String, String>> {
        let path = self.secrets_path();
        if !path.exists() {
            return Ok(BTreeMap::new());
        }
        let raw = fs::read_to_string(&path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    pub fn save_secrets(&self, secrets: &BTreeMap<String, String>) -> Result<()> {
        fs::create_dir_all(&self.root)?;
        let bytes = serde_json::to_vec_pretty(secrets)?;
        write_atomic(&self.secrets_path(), &bytes, true)
    }

    pub fn create_restore_point(&self, label: &str) -> Result<PathBuf> {
        fs::create_dir_all(self.backups_dir())?;
        let safe_label: String = label
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' })
            .collect();
        let path = self
            .backups_dir()
            .join(format!("{}-{}.json", crate::types::now_ms(), safe_label));
        let current = self.load()?;
        let bytes = serde_json::to_vec_pretty(&current)?;
        write_atomic(&path, &bytes, true)?;
        Ok(path)
    }

    // One rename commits the import. No writes to the secret store, even on rollback.
    pub(crate) fn commit_config_import(&self, before: &PersistedState, after: &PersistedState) -> Result<PathBuf> {
        let backup = self.backups_dir().join(format!("{}-config-{}.json", crate::types::now_ms(), uuid::Uuid::new_v4()));
        write_atomic(&backup, &serde_json::to_vec_pretty(before)?, true)?;
        write_atomic(&self.state_path(), &serde_json::to_vec_pretty(after)?, true)?;
        Ok(backup)
    }

    pub fn export_redacted_share_code(&self) -> Result<serde_json::Value> {
        let mut state = self.load()?;
        state.settings.personal_instructions.clear();
        for server in &mut state.mcp_servers {
            server.args.clear();
            server.command_or_url.clear();
            server.source.clear();
            server.status.clear();
        }
        for backend in &mut state.custom_backends {
            backend.command.clear();
            backend.args.clear();
            backend.resolved_path = None;
            backend.auth_status.clear();
        }
        for ch in &mut state.channels {
            ch.headers.clear();
            ch.extra_env.clear();
            if !shareable_endpoint(&ch.base_url) {
                ch.base_url.clear();
            }
            ch.api_key = None;
            ch.api_key_masked = "[REDACTED]".to_owned();
        }
        Ok(serde_json::json!({
            "format": "dsh-nsh-share-v1",
            "exportedAt": crate::types::now_ms(),
            "settings": state.settings,
            "plugins": state.plugins,
            "mcpServers": state.mcp_servers,
            "channels": state.channels,
            "customBackends": state.custom_backends,
        }))
    }
}

pub(crate) fn shareable_endpoint(raw: &str) -> bool {
    url::Url::parse(raw).is_ok_and(|url| {
        url.scheme() == "https" && url.has_host() && url.username().is_empty()
            && url.password().is_none() && url.query().is_none() && url.fragment().is_none()
            && matches!(url.path(), "/" | "/v1" | "/v1/" | "/api" | "/api/" | "/api/v1" | "/api/v1/")
            && (raw == url.as_str() || raw == url.as_str().trim_end_matches('/'))
    })
}

pub fn write_atomic(path: &Path, bytes: &[u8], restrictive: bool) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!("tmp-{}", uuid::Uuid::new_v4()));
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    if restrictive {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    #[cfg(not(unix))]
    let _ = restrictive;
    let mut file = options.open(&tmp)?;
    let result = std::io::Write::write_all(&mut file, bytes);
    drop(file);
    if let Err(error) = result.and_then(|_| fs::rename(&tmp, path)) {
        let _ = fs::remove_file(&tmp);
        return Err(error.into());
    }
    Ok(())
}

pub fn mask_secret(secret: &str) -> String {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "••••••••".to_owned();
    }
    let prefix: String = chars[..4].iter().collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}••••{suffix}")
}

fn default_seeded_state() -> PersistedState {
    let cwd = std::env::current_dir()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| ".".to_owned());
    let name = Path::new(&cwd)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace")
        .to_owned();

    let mut state = PersistedState {
        settings: AppSettings::default(),
        workspaces: vec![WorkspaceRecord {
            id: "ws-default".to_owned(),
            name,
            path: cwd,
            exec_host_id: None,
            git_branch: None,
            order: 0,
        }],
        plugins: default_official_plugins(),
        ..PersistedState::default()
    };
    state.channels.push(ModelChannel {
        id: "deepseek-official".to_owned(),
        name: "DeepSeek Official".to_owned(),
        protocol: ChannelProtocol::OpenaiChat,
        base_url: "https://api.deepseek.com/v1".to_owned(),
        api_key_masked: String::new(),
        api_key: None,
        transport: "direct".to_owned(),
        models: vec!["deepseek-reasoner".to_owned(), "deepseek-chat".to_owned()],
        slots: BTreeMap::from([("default".to_owned(), "deepseek-reasoner".to_owned())]),
        fallback_ids: Vec::new(),
        headers: BTreeMap::new(),
        extra_env: BTreeMap::new(),
        enabled: true,
    });
    state
}

pub fn default_official_plugins() -> Vec<PluginEntry> {
    vec![
        PluginEntry {
            id: "@deepseek-ai/dsh-timeline".to_owned(),
            name: "Task Timeline".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Task tree, progress bar, and chronicle panel.".to_owned(),
            capabilities: vec!["panel".to_owned(), "command".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-experimental-forge-bundle".to_owned(),
            name: "Forge & Pull Requests".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Local git diff, commits, and pull request checks.".to_owned(),
            capabilities: vec!["git".to_owned(), "panel".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-experimental-tool-worktree".to_owned(),
            name: "Git Worktree".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Isolated worktree creation and cleanup.".to_owned(),
            capabilities: vec!["tool".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-experimental-terminal-bundle".to_owned(),
            name: "Interactive Terminal".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Multi-tab host and session PTY terminal.".to_owned(),
            capabilities: vec!["terminal".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-client-ui-connectors".to_owned(),
            name: "Connectors & MCP".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Manage MCP servers and external connectors.".to_owned(),
            capabilities: vec!["mcp".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-experimental-session-search".to_owned(),
            name: "Session Search".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Full-text search across conversation transcripts.".to_owned(),
            capabilities: vec!["search".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-experimental-plugin-market-bundle".to_owned(),
            name: "Plugin Market".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Browse and install DSH plugin bundles.".to_owned(),
            capabilities: vec!["market".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-client-ui-exec-host".to_owned(),
            name: "Execution Host".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Run session tools on local or remote SSH hosts.".to_owned(),
            capabilities: vec!["remote".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-session-auto-resume".to_owned(),
            name: "Session Auto-Resume".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Recover interrupted turns automatically.".to_owned(),
            capabilities: vec!["session".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-experimental-voice-input-bundle".to_owned(),
            name: "Voice Input".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Voice dictation and streaming ASR.".to_owned(),
            capabilities: vec!["voice".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-read-aloud-bundle".to_owned(),
            name: "Read Aloud".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Sentence-chunked text-to-speech playback.".to_owned(),
            capabilities: vec!["tts".to_owned()],
        },
        PluginEntry {
            id: "@deepseek-ai/dsh-experimental-cot-translation-bundle".to_owned(),
            name: "Reasoning Translation".to_owned(),
            version: "bundled".to_owned(),
            group: "official".to_owned(),
            enabled: true,
            description: "Translate chain-of-thought reasoning inline.".to_owned(),
            capabilities: vec!["reasoning".to_owned()],
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn roundtrip_and_secret_masking() {
        let dir = tempdir().unwrap();
        let store = StateStore::new(dir.path());
        let mut state = store.load().unwrap();
        state.channels[0].api_key = Some("sk-1234567890abcdef".to_owned());
        store.save(&state).unwrap();

        let raw_state = fs::read_to_string(store.state_path()).unwrap();
        assert!(!raw_state.contains("sk-1234567890abcdef"));
        assert!(raw_state.contains("sk-1••••cdef"));

        let reloaded = store.load().unwrap();
        assert_eq!(
            reloaded.channels[0].api_key.as_deref(),
            Some("sk-1234567890abcdef")
        );

        let share = store.export_redacted_share_code().unwrap();
        let share_str = share.to_string();
        assert!(!share_str.contains("sk-1234567890abcdef"));
        assert!(share_str.contains("[REDACTED]"));
    }
}

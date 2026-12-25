use super::{DshNshService, PersistedState, StateStore};
use crate::store::shareable_endpoint;
use crate::types::ModelChannel;
use anyhow::{Result, anyhow, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::io::Read;

const LIMIT: usize = 1024 * 1024;
const INVALID: &str = "Invalid or unsupported configuration share";

fn decode(text: &str) -> Result<Value> {
    ensure!(text.len() <= LIMIT, INVALID);
    let text = text.trim();
    let envelope: Value;
    let code = if text.starts_with('{') {
        envelope = serde_json::from_str(text)?;
        if envelope["format"] == "dsh-nsh-share-v1" {
            ensure!(envelope["settings"].is_object(), INVALID);
            return Ok(envelope);
        }
        ensure!(envelope["dshgo"] == 1, INVALID);
        envelope["code"].as_str().ok_or_else(|| anyhow!(INVALID))?
    } else {
        text
    };
    let (data, checksum) = code.split_once('.').ok_or_else(|| anyhow!(INVALID))?;
    let bytes = B64.decode(data)?;
    let mut body = Vec::new();
    let mut decoder = flate2::read::DeflateDecoder::new(bytes.as_slice());
    decoder.by_ref().take(LIMIT as u64 + 1).read_to_end(&mut body)?;
    ensure!(body.len() <= LIMIT && decoder.total_in() == bytes.len() as u64, INVALID);
    ensure!(B64.encode(&Sha256::digest(&body)[..6]) == checksum, INVALID);
    let profile: Value = serde_json::from_slice(&body)?;
    ensure!(profile["v"] == 1 && profile["kind"] == "profile", INVALID);
    let mut settings = json!({});
    let mut skipped = 0;
    if let Some(namespaces) = profile.get("settings") {
        for (ns, section) in namespaces.as_object().ok_or_else(|| anyhow!(INVALID))? {
            ensure!(section.is_object(), INVALID);
            match (ns.as_str(), section["preference"].as_str()) {
                ("locale", Some("zh" | "zh-CN")) => settings["lang"] = json!("zh-CN"),
                ("locale", Some("en")) => settings["lang"] = json!("en"),
                ("ui-theme", Some(value @ ("system" | "light" | "dark"))) => settings["colorScheme"] = json!(value),
                _ => skipped += 1,
            }
        }
    }
    for section in ["plugins", "skills", "workshop", "presets"] {
        skipped += list(&profile, section)?.len();
    }
    skipped += usize::from(profile["agentsMd"].is_string());
    Ok(json!({"settings":settings, "unsupported":skipped}))
}

fn list<'a>(data: &'a Value, key: &str) -> Result<&'a [Value]> {
    match data.get(key) {
        None => Ok(&[]),
        Some(Value::Array(items)) if items.len() <= 256 => Ok(items),
        _ => Err(anyhow!(INVALID)),
    }
}

// Permit only presentation settings. Never import permissions, profiles, routes,
// launch options, instructions or executable/plugin definitions from a share.
fn allowed(key: &str, value: &Value) -> bool {
    let options: &[&str] = match key {
        "lang" => &["zh-CN", "en"],
        "colorScheme" => &["light", "dark", "system"],
        "diffLayout" => &["auto", "split", "unified"],
        "scrollGutter" => &["timeline", "scrollbar", "none"],
        "chatTextSize" => &["compact", "normal", "large"],
        "mathRendering" => &["auto", "source"],
        "transcriptView" => &["standard", "compact", "detailed", "verbose"],
        "collapseTiming" => &["completion", "next-input"],
        "foldedReplies" => &["all", "final"],
        "minimal" | "smoothStreaming" | "thinkingFold" | "turnUsageRow" | "foldTerminalCommand"
        | "jobGroupFold" | "mermaidDiagrams" | "hardwareEnterSends" | "vimMode" => return value.is_boolean(),
        _ => return false,
    };
    value.as_str().is_some_and(|v| options.contains(&v))
}

fn channel(item: &Value) -> Result<ModelChannel> {
    let mut ch: ModelChannel = serde_json::from_value(item.clone())?;
    ensure!(shareable_endpoint(&ch.base_url), INVALID);
    ensure!(matches!(ch.transport.as_str(), "direct" | "gateway"), INVALID);
    ensure!(!ch.id.is_empty() && ch.id.len() <= 96 && ch.id.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)), INVALID);
    ensure!(!ch.name.trim().is_empty() && ch.name.len() <= 128 && !ch.name.chars().any(char::is_control), INVALID);
    ensure!(ch.models.len() <= 128 && ch.models.iter().all(|m| !m.is_empty() && m.len() <= 128
        && m.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._/:".contains(&b))), INVALID);
    ch.slots.clear();
    ch.headers.clear();
    ch.extra_env.clear();
    ch.fallback_ids.clear();
    ch.api_key = None;
    ch.api_key_masked.clear();
    ch.enabled = false;
    Ok(ch)
}

struct Plan {
    rows: Vec<Value>,
    channels: Vec<ModelChannel>,
    skipped: usize,
    unchanged: usize,
}

fn plan(store: &StateStore, state: &PersistedState, data: &Value) -> Result<Plan> {
    let current = serde_json::to_value(&state.settings)?;
    let mut plan = Plan { rows: vec![], channels: vec![], skipped: 0, unchanged: 0 };
    for (key, value) in data["settings"].as_object().ok_or_else(|| anyhow!(INVALID))? {
        if !allowed(key, value) {
            plan.skipped += 1;
        } else if current[key] == *value {
            plan.unchanged += 1;
        } else {
            let old = if allowed(key, &current[key]) { current[key].clone() } else { Value::Null };
            plan.rows.push(json!({"id":format!("settings:{key}"), "kind":"setting", "label":key, "before":old, "after":value}));
        }
    }
    if data["format"] != "dsh-nsh-share-v1" {
        plan.skipped += data["unsupported"].as_u64().unwrap_or_default() as usize;
        return Ok(plan);
    }
    for key in ["plugins", "mcpServers", "customBackends"] {
        plan.skipped += list(data, key)?.len();
    }
    let channels = list(data, "channels")?;
    if channels.is_empty() { return Ok(plan); }
    let secrets = store.load_secrets()?;
    let mut seen = BTreeSet::new();
    for item in channels {
        let Ok(ch) = channel(item) else { plan.skipped += 1; continue };
        ensure!(seen.insert(ch.id.clone()), INVALID);
        // Never replace a credential-bearing endpoint or revive an orphan key.
        if state.channels.iter().any(|existing| existing.id == ch.id) || secrets.contains_key(&ch.id)
            || state.agent_channel_routes.values().any(|id| id == &ch.id)
            || state.channels.iter().any(|existing| existing.fallback_ids.contains(&ch.id)) {
            plan.skipped += 1;
            continue;
        }
        plan.rows.push(json!({"id":format!("channel:{}",ch.id), "kind":"channel", "label":ch.id,
            "before":null, "after":ch.base_url}));
        plan.channels.push(ch);
    }
    Ok(plan)
}

fn run(store: &StateStore, state: &mut PersistedState, action: &str, params: Value) -> Result<Value> {
    let code = params["code"].as_str().ok_or_else(|| anyhow!(INVALID))?;
    let data = decode(code).map_err(|_| anyhow!(INVALID))?;
    let plan = plan(store, state, &data).map_err(|_| anyhow!(INVALID))?;
    let revision = B64.encode(Sha256::new().chain_update(code).chain_update(serde_json::to_vec(&plan.rows)?).finalize());
    if action == "share/configPreview" {
        return Ok(json!({"revision":revision, "changes":plan.rows, "skipped":plan.skipped, "unchanged":plan.unchanged}));
    }
    ensure!(action == "share/configApply" && params["revision"].as_str() == Some(revision.as_str()), "Preview again before importing");
    let ids = params["selected"].as_array().ok_or_else(|| anyhow!(INVALID))?;
    ensure!(!ids.is_empty() && ids.len() <= plan.rows.len(), "Invalid selection");
    let selected: BTreeSet<_> = ids.iter().filter_map(Value::as_str).collect();
    ensure!(selected.len() == ids.len() && selected.iter().all(|id|
        plan.rows.iter().any(|row| row["id"].as_str() == Some(*id))), "Invalid selection");
    let mut next = state.clone();
    let mut settings = serde_json::to_value(&next.settings)?;
    for id in &selected {
        if let Some(key) = id.strip_prefix("settings:") {
            settings[key] = data["settings"][key].clone();
        }
    }
    next.settings = serde_json::from_value(settings).map_err(|_| anyhow!(INVALID))?;
    next.channels.extend(plan.channels.into_iter().filter(|ch| selected.contains(format!("channel:{}", ch.id).as_str())));
    let backup = store.commit_config_import(state, &next)
        .map_err(|_| anyhow!("Backup or import failed; original configuration retained"))?;
    *state = next;
    Ok(json!({"applied":selected.len(), "backup":backup}))
}

// One undo receipt per service, never accept a caller-provided path. Only retain
// the preference delta and the newly created, credential-free channels.
pub(super) struct Undo {
    token: String,
    settings: Vec<(String, Value, Value)>,
    channels: Vec<ModelChannel>,
}

impl Undo {
    fn capture(before: &Value, count: usize, state: &PersistedState) -> Self {
        let after = json!(state.settings);
        let settings = before.as_object().unwrap().iter().filter(|(k,v)| after[k.as_str()] != **v)
            .map(|(k,v)| (k.clone(),v.clone(),after[k].clone())).collect();
        Self { token: uuid::Uuid::new_v4().to_string(), settings, channels: state.channels[count..].to_vec() }
    }

    fn restore(&self, store: &StateStore, state: &mut PersistedState, params: &Value) -> Result<Value> {
        ensure!(params["confirmed"] == true && params["token"].as_str() == Some(self.token.as_str()), "Invalid undo receipt");
        let mut next = state.clone();
        let mut settings = serde_json::to_value(&next.settings)?;
        for (key, previous, expected) in &self.settings {
            ensure!(settings[key] == *expected, "Imported setting changed; undo cancelled");
            settings[key] = previous.clone();
        }
        next.settings = serde_json::from_value(settings)?;
        for added in &self.channels {
            let index = next.channels.iter().position(|c| c.id == added.id).ok_or_else(|| anyhow!("Channel missing"))?;
            let ch = &next.channels[index];
            ensure!(ch.api_key.is_none() && ch.headers.is_empty() && ch.extra_env.is_empty() && json!(ch) == json!(added), "Imported channel changed; undo cancelled");
            next.channels.remove(index);
        }
        store.commit_config_import(state, &next)?;
        *state = next;
        Ok(json!({"ok":true}))
    }
}

impl DshNshService {
    pub(super) async fn config_import_action(&self, action: &str, params: Value) -> Result<Value> {
        let mut state = self.state.lock().unwrap();
        if action == "share/configUndo" {
            let mut slot = self.config_undo.lock().unwrap();
            let reply = slot.as_ref().ok_or_else(|| anyhow!("No recent import"))?.restore(&self.store, &mut state, &params)?;
            *slot = None;
            return Ok(reply);
        }
        if action != "share/configApply" { return run(&self.store, &mut state, action, params); }
        let before = serde_json::to_value(&state.settings)?;
        let count = state.channels.len();
        let mut reply = run(&self.store, &mut state, action, params)?;
        let undo = Undo::capture(&before, count, &state);
        reply["undo"] = json!(undo.token);
        *self.config_undo.lock().unwrap() = Some(undo);
        Ok(reply)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::io::Write;

    #[test]
    fn go_profile_checksum_and_envelope() {
        let body = br#"{"v":1,"kind":"profile","settings":{"locale":{"preference":"zh"},"ui-theme":{"preference":"dark"},"permission":{"mode":"all"}}}"#;
        let mut encoder = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(body).unwrap();
        let code = format!("{}.{}", B64.encode(encoder.finish().unwrap()), B64.encode(&Sha256::digest(body)[..6]));
        let decoded = decode(&json!({"dshgo":1,"code":code}).to_string()).unwrap();
        assert_eq!(decoded["settings"], json!({"lang":"zh-CN","colorScheme":"dark"}));
        assert_eq!(decoded["unsupported"], 1);
        assert!(decode(&format!("{code}x")).is_err());
        assert!(decode(&"x".repeat(LIMIT + 1)).is_err());
    }

    #[test]
    fn selective_import_preserves_credentials_and_rejects_stale_plans() {
        let dir = tempfile::tempdir().unwrap();
        let store = StateStore::new(dir.path());
        let mut state = store.load().unwrap();
        state.channels[0].api_key = Some("fixture-secret-key".into());
        state.channels[0].headers.insert("Authorization".into(), "fixture-secret-header".into());
        state.channels[0].extra_env.insert("TOKEN".into(), "fixture-secret-env".into());
        state.settings.personal_instructions = "fixture-secret-text".into();
        store.save(&state).unwrap();
        let secrets = fs::read(store.secrets_path()).unwrap();
        let mut share = store.export_redacted_share_code().unwrap();
        assert!(!share.to_string().contains("fixture-secret"));
        share["settings"]["lang"] = json!("zh-CN");
        share["settings"]["minimal"] = json!(true);
        share["settings"]["defaultPermission"] = json!("all");
        let mut new = share["channels"][0].clone();
        new["id"] = json!("new");
        new["apiKey"] = json!("fixture-secret-injected");
        new["headers"] = json!({"Authorization":"fixture-secret-header"});
        share["channels"].as_array_mut().unwrap().push(new);
        let code = share.to_string();
        let preview = run(&store, &mut state, "share/configPreview", json!({"code":code})).unwrap();
        assert!(!preview.to_string().contains("fixture-secret"));
        assert!(!store.backups_dir().exists());
        let mut args = json!({"code":code,"revision":preview["revision"],"selected":["settings:defaultPermission"]});
        assert!(run(&store, &mut state, "share/configApply", args.clone()).is_err());
        args["selected"] = json!(["settings:lang", "channel:new"]);
        let done = run(&store, &mut state, "share/configApply", args.clone()).unwrap();
        assert!(run(&store, &mut state, "share/configApply", args).is_err());
        let before: PersistedState = serde_json::from_slice(&fs::read(done["backup"].as_str().unwrap()).unwrap()).unwrap();
        let undo = Undo::capture(&json!(before.settings), before.channels.len(), &state);
        let receipt = json!({"confirmed":true,"token":undo.token});
        let mut changed = state.clone();
        changed.channels.last_mut().unwrap().api_key = Some("new-secret".into());
        assert!(undo.restore(&store, &mut changed, &receipt).is_err());
        assert!(undo.restore(&store, &mut changed, &json!({"token":"invalid"})).is_err());
        assert_eq!(before.settings.lang, "en");
        assert_eq!(before.channels.len(), 1);
        let saved = store.load().unwrap();
        assert_eq!(saved.settings.lang, "zh-CN");
        assert!(!saved.settings.minimal);
        assert_eq!(saved.settings.default_permission, before.settings.default_permission);
        assert_eq!(fs::read(store.secrets_path()).unwrap(), secrets);
        assert!(saved.channels[1].api_key.is_none() && saved.channels[1].headers.is_empty() && !saved.channels[1].enabled);
        state.settings.minimal = true;
        undo.restore(&store, &mut state, &receipt).unwrap();
        assert_eq!(state.settings.lang, "en");
        assert!(state.settings.minimal);
        assert_eq!(store.load().unwrap().channels.len(), 1);
        assert_eq!(fs::read(store.secrets_path()).unwrap(), secrets);
    }

    #[test]
    fn failed_commit_never_publishes_partial_state() {
        let dir = tempfile::tempdir().unwrap();
        let store = StateStore::new(dir.path());
        let mut state = store.load().unwrap();
        let code = json!({"format":"dsh-nsh-share-v1","settings":{"minimal":true}}).to_string();
        let preview = run(&store, &mut state, "share/configPreview", json!({"code":code})).unwrap();
        let params = json!({"code":code,"revision":preview["revision"],"selected":["settings:minimal"]});
        fs::create_dir_all(store.state_path()).unwrap(); // fail the final rename
        assert!(run(&store, &mut state, "share/configApply", params).is_err());
        assert!(!state.settings.minimal);
        assert_eq!(fs::read_dir(store.backups_dir()).unwrap().count(), 1);
        assert!(!store.secrets_path().exists());
        assert_eq!(fs::read_dir(store.root()).unwrap().count(), 2);
    }
}

use super::*;
use anyhow::ensure;
use tokio::time::{Duration, Instant};

const PACKAGE: &str = "@deepseek-ai/dsh-client-ui-sidechat";

// Side sessions belong to the Host, not to the persisted sidebar. Each open
// tab owns its own follow so it cannot retire the main session's stream.
pub(super) struct SideSession {
    summary: SessionSummary,
    watch: Arc<Mutex<Option<follow::Follow>>>,
    start_seq: Option<u64>,
}

impl SideSession {
    fn new(summary: SessionSummary) -> Self {
        Self {
            summary,
            watch: Default::default(),
            start_seq: None,
        }
    }
}

impl DshNshService {
    pub(in crate::service) fn reset_side_sessions(&self) {
        self.extensions.side_sessions.lock().unwrap().clear();
    }

    pub(in crate::service) fn side_watch(
        &self,
        sid: &str,
    ) -> Option<Arc<Mutex<Option<follow::Follow>>>> {
        self.extensions
            .side_sessions
            .lock()
            .unwrap()
            .get(sid)
            .map(|s| s.watch.clone())
    }

    pub(in crate::service) fn side_summary(&self, sid: &str) -> Option<SessionSummary> {
        self.extensions
            .side_sessions
            .lock()
            .unwrap()
            .get(sid)
            .map(|s| s.summary.clone())
    }

    pub(in crate::service) fn update_side_inventory(&self, rows: BTreeMap<String, SessionSummary>) {
        let mut sides = self.extensions.side_sessions.lock().unwrap();
        // A list started before a fork can arrive after it. Do not retire live tabs.
        sides.retain(|id, side| rows.contains_key(id) || side.watch.lock().unwrap().is_some());
        for (id, summary) in rows {
            if let Some(side) = sides.get_mut(&id) {
                side.summary = summary;
            } else {
                sides.insert(id, SideSession::new(summary));
            }
        }
    }

    pub(super) async fn list_side_questions(&self, params: &Value) -> Result<Value> {
        let parent = require_str(params, "sessionId")?;
        let lease = self.connection.read().await;
        let conn = lease
            .as_ref()
            .ok_or_else(|| anyhow!("runtime/not-connected"))?;
        // Use the same authenticated inventory and device lease as sessions/list.
        // Never create a conversation or start a follow just to list activities.
        self.sync_host_sessions(conn).await?;
        self.side_activity_rows(&parent)
    }

    fn side_activity_rows(&self, parent: &str) -> Result<Value> {
        let state = self.state.lock().unwrap();
        ensure!(
            state
                .local_sessions
                .iter()
                .any(|s| s.id == parent && s.backend == "dsh" && !s.archived),
            "btw/invalid-parent"
        );
        let sides = self.extensions.side_sessions.lock().unwrap();
        let mut rows = Vec::new();
        for side in sides.values() {
            let s = &side.summary;
            if s.id == parent
                || s.parent_session_id.as_deref() != Some(parent)
                || s.archived
                || state.archived_sessions.contains(&s.id)
                || s.backend != "dsh"
            {
                continue;
            }
            rows.push(
                json!({"id":s.id,"origin":"side","parentSessionId":parent,"title":s.title,
                "state":s.state,"updatedAt":s.updated_at,"startSeq":side.start_seq}),
            );
        }
        rows.sort_by_key(|s| std::cmp::Reverse(s["updatedAt"].as_u64().unwrap_or(0)));
        Ok(json!({"sessions":rows}))
    }

    pub(super) fn close_side_question(&self, params: &Value) -> Result<Value> {
        let parent = require_str(params, "sessionId")?;
        let child = require_str(params, "threadId")?;
        let sides = self.extensions.side_sessions.lock().unwrap();
        let Some(side) = sides.get(&child) else {
            return Ok(json!({"ok":true}));
        };
        {
            ensure!(
                side.summary.parent_session_id.as_ref() == Some(&parent),
                "btw/invalid-thread"
            );
            side.watch.lock().unwrap().take();
        }
        drop(sides);
        self.reducers.lock().unwrap().remove(&child);
        Ok(json!({"ok":true}))
    }

    fn local_sidechat_profile(&self, status: &RuntimeStatus, conn: &DshConnection) -> bool {
        self.active_gateway.lock().unwrap().is_none()
            && !status.safe_mode
            && status.profile == self.runtime.profile()
            && status.connected
            && status.dsh_pid.is_some()
            && status.dsh_url.as_deref() == Some(conn.base_url.as_str())
    }

    pub(super) async fn sidechat_status(&self) -> Result<Value> {
        let _guard = self
            .lifecycle
            .try_lock()
            .map_err(|_| anyhow!("btw/runtime-busy"))?;
        let conn = self.host_connection().await?;
        let local = self.local_sidechat_profile(&self.runtime.status(), &conn);
        // A selected bundle can be awaiting a restart. Only the running
        // plugin inventory can tell us whether the module is active now.
        let (plugins, bundles) = tokio::try_join!(
            self.management("plugins/list", json!({})),
            self.management("plugins/bundles", json!({})),
        )?;
        let plugin = plugins
            .as_array()
            .ok_or_else(|| anyhow!("btw/invalid-plugin-list"))?
            .iter()
            .find(|p| p["moduleName"] == PACKAGE);
        let bundle = bundles
            .as_array()
            .ok_or_else(|| anyhow!("btw/invalid-catalog"))?
            .iter()
            .find(|b| b["name"] == PACKAGE);
        let installed = plugin.is_some()
            || bundle.is_some_and(|b| {
                matches!(b["availability"].as_str(), Some("installation" | "profile"))
            });
        let enabled = plugin.is_some_and(|p| {
            p["enabled"] == true
                && !matches!(
                    p["fiberPhase"].as_str(),
                    Some("failed" | "disposed" | "inactive")
                )
        });
        let writable = plugin.is_none_or(|p| p["readOnlyReason"].is_null())
            && bundle.is_none_or(|b| b["readOnlyReason"].is_null());
        Ok(
            json!({"installed":installed,"enabled":enabled,"canInstall":local && writable && !enabled}),
        )
    }

    // Explicit native action only. Never run a command, accept an arbitrary
    // package spec, grant script permissions, or restart a running profile.
    pub(super) async fn install_sidechat(&self) -> Result<Value> {
        // Pin the selected profile across discovery and installation; a concurrent
        // gateway switch must not redirect the mutation to another computer.
        let _guard = self
            .lifecycle
            .try_lock()
            .map_err(|_| anyhow!("btw/runtime-busy"))?;
        let status = self.runtime.status();
        ensure!(
            self.active_gateway.lock().unwrap().is_none(),
            "btw/local-profile-required"
        );
        ensure!(
            !status.safe_mode && status.profile == self.runtime.profile(),
            "btw/normal-profile-required"
        );
        let conn = self.host_connection().await?;
        ensure!(
            self.local_sidechat_profile(&status, &conn),
            "btw/local-profile-required"
        );

        let catalog = self.management("plugins/bundles", json!({})).await?;
        let bundle = catalog
            .as_array()
            .ok_or_else(|| anyhow!("btw/invalid-catalog"))?
            .iter()
            .find(|row| row["name"] == PACKAGE);
        let success = |restart: bool| {
            json!({
                "ok":true, "profile":status.profile, "restartRequired":restart
            })
        };
        let outcome = match bundle {
            Some(row) if row["enabled"] == true && row["availability"] != "missing" => {
                ensure!(row["error"].is_null(), "btw/plugin-load-failed");
                let plugins = self.management("plugins/list", json!({})).await?;
                let entries = plugins
                    .as_array()
                    .ok_or_else(|| anyhow!("btw/invalid-plugin-list"))?;
                let Some(entry) = entries.iter().find(|p| p["moduleName"] == PACKAGE) else {
                    // Already selected but not loaded on a Host without hot reload.
                    return Ok(success(true));
                };
                if entry["enabled"] == true {
                    return Ok(success(false));
                }
                self.management(
                    "plugins/toggle",
                    json!({
                        "id":require_str(entry, "entryId")?, "enabled":true
                    }),
                )
                .await?
            }
            Some(row)
                if matches!(
                    row["availability"].as_str(),
                    Some("installation" | "profile")
                ) =>
            {
                self.management(
                    "plugins/toggleBundle",
                    json!({"name":PACKAGE,"enabled":true}),
                )
                .await?
            }
            _ => {
                // The experimental package need not be a shipped catalog entry.
                // Only a versioned official target for this same package may
                // replace its fixed registry name, never a link or custom URL.
                let spec = bundle
                    .filter(|r| r["official"] == true)
                    .and_then(|r| {
                        let target = &r["installTarget"];
                        let version = target["version"].as_str()?;
                        let spec = target["spec"].as_str()?;
                        (spec == format!("{PACKAGE}@{version}")
                            && !version.is_empty()
                            && version
                                .bytes()
                                .all(|c| c.is_ascii_alphanumeric() || b".-+".contains(&c)))
                        .then_some(spec)
                    })
                    .unwrap_or(PACKAGE);
                self.management(
                    "plugins/install",
                    json!({
                        "spec":spec, "enabled":true, "saveExact":true
                    }),
                )
                .await?
            }
        };
        ensure!(
            !outcome["pendingBuilds"]
                .as_array()
                .is_some_and(|v| !v.is_empty()),
            "btw/plugin-build-approval-required"
        );
        match outcome["application"].as_str() {
            Some("applied") => Ok(success(false)),
            Some("restart-required") => Ok(success(true)),
            Some("overridden") => bail!("btw/plugin-overridden"),
            Some("cancelled") => bail!("btw/plugin-cancelled"),
            _ => bail!(
                "btw/plugin-install-failed: {}",
                outcome["error"]["code"].as_str().unwrap_or("unknown")
            ),
        }
    }

    pub(super) async fn ask_side_question(&self, params: &Value) -> Result<Value> {
        let parent = require_str(params, "sessionId")?;
        let question = require_str(params, "question")?;
        let conn = self
            .host_connection()
            .await
            .map_err(|e| anyhow!("btw/unsupported: {e}"))?;
        let source = self.session_summary(&parent)?;
        ensure!(
            source.backend == "dsh" && !source.archived && self.side_summary(&parent).is_none(),
            "btw/unsupported: requires a DSH main session"
        );
        let new = params["threadId"].is_null();
        let child = if new {
            let prefix = if self.settings().lang == "zh-CN" {
                "侧边对话"
            } else {
                "Side conversation"
            };
            // Only Sidechat clears inherited queued input, goals and plan state before publication.
            let fork = conn
                .rpc_call(
                    "sidechat/fork",
                    json!({"request":{"sessionId":parent,"titlePrefix":prefix}}),
                )
                .await?;
            let id = require_str(&fork, "sessionId")?;
            ensure!(
                id != parent
                    && !self
                        .state
                        .lock()
                        .unwrap()
                        .local_sessions
                        .iter()
                        .any(|s| s.id == id),
                "btw/invalid-fork-id"
            );
            let summary = SessionSummary {
                projection_values: Value::Null,
                id: id.clone(),
                title: prefix.into(),
                parent_session_id: Some(parent.clone()),
                state: SessionStateKind::Idle,
                message_count: 0,
                unread: false,
                pinned: false,
                archived: false,
                preview: String::new(),
                created_at: now_ms(),
                updated_at: now_ms(),
                ..source
            };
            {
                let mut st = self.state.lock().unwrap();
                st.side_session_ids.insert(id.clone());
                st.local_sessions.retain(|s| s.id != id);
                let _ = self.store.save(&st);
            }
            self.extensions
                .side_sessions
                .lock()
                .unwrap()
                .entry(id.clone())
                .or_insert_with(|| SideSession::new(summary));
            id
        } else {
            require_str(params, "threadId")?
        };
        ensure!(
            !self
                .state
                .lock()
                .unwrap()
                .archived_sessions
                .contains(&child),
            "btw/invalid-thread"
        );
        let summary = self
            .extensions
            .side_sessions
            .lock()
            .unwrap()
            .get(&child)
            .filter(|s| {
                child != parent
                    && !s.summary.archived
                    && s.summary.parent_session_id.as_ref() == Some(&parent)
            })
            .map(|s| s.summary.clone())
            .ok_or_else(|| anyhow!("btw/invalid-thread"))?;
        let live = self.watch_session(conn.clone(), &summary);
        let result = async {
            let deadline = Instant::now() + Duration::from_secs(10);
            ensure!(host::wait_for_follow(&live, deadline, |s| s.ready).await?, "session/snapshot-pending");
            self.check_follow(&live)?;
            let start = {
                let view = live.lock().unwrap();
                let reducer = &view.reducer;
                if new { reducer.state.cursor.saturating_add(1) }
                else { reducer.state.items.get(reducer.hidden_rows).map_or_else(|| reducer.state.cursor.saturating_add(1), |row| row.seq) }
            };
            let start_seq = {
                let mut sides = self.extensions.side_sessions.lock().unwrap();
                let side = sides.get_mut(&child).ok_or_else(|| anyhow!("btw/invalid-thread"))?;
                *side.start_seq.get_or_insert(start)
            };
            if !params["selection"].is_null() {
                let provider = require_str(&params["selection"], "provider")?;
                let model = require_str(&params["selection"], "model")?;
                let mut request = json!({"sessionId":child, "provider":provider, "model":model});
                if !params["selection"]["reasoningEffort"].is_null() {
                    request["reasoningEffort"] = require_str(&params["selection"], "reasoningEffort")?.into();
                }
                conn.rpc_call("session/selectModel", json!({"request":request})).await?;
            }
            let request_id = uuid::Uuid::new_v4().to_string();
            let transcript = self.prompt_host_session(summary, &question, "queue", &[], Some(&request_id)).await?;
            Ok(json!({"threadId":child, "requestId":request_id, "startSeq":start_seq, "transcript":transcript}))
        }.await;
        if new && result.is_err() {
            // Host checks its log before archiving: an uncertain send is never deleted.
            let _ = self.close_side_question(&json!({"sessionId":parent, "threadId":child}));
            let _ = conn
                .rpc_call(
                    "sidechat/archiveUnused",
                    json!({"request":{"sessionId":child}}),
                )
                .await;
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::host_tests::{attach, response, service};
    use axum::{Json, Router, routing::post};

    #[tokio::test]
    async fn unavailable_sidechat_never_creates_an_ordinary_fork() -> Result<()> {
        let (_dir, svc) = service();
        svc.state.lock().unwrap().settings.lang = "zh-CN".into();
        svc.install_host_inventory(svc.children.begin_list(), &[json!({"sessionId":"main"})])?;
        let app = Router::new().route("/api/sidechat/fork", post(|Json(req): Json<Value>| async move {
            assert_eq!(req["payload"]["args"]["request"], json!({"sessionId":"main","titlePrefix":"侧边对话"}));
            response(&req, json!({"ok":false,"error":{"code":"gateway/method-unavailable","message":"unknown endpoint"}}))
        }));
        let server = attach(&svc, app).await;
        let result = svc
            .ask_side_question(&json!({"sessionId":"main","question":"test"}))
            .await;
        server.abort();
        assert!(
            result
                .unwrap_err()
                .to_string()
                .contains("gateway/method-unavailable")
        );
        assert_eq!(svc.side_activity_rows("main")?["sessions"], json!([]));
        Ok(())
    }

    #[tokio::test]
    async fn side_activity_requires_live_device_and_matching_origin_parent() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let svc = DshNshService::new(dir.path().to_owned(), "nsh".into(), 4820)?;
        svc.install_host_inventory(svc.children.begin_list(), &[
            json!({"sessionId":"parent"}),
            json!({"sessionId":"fork","parentSessionId":"parent"}),
            json!({"sessionId":"agent","parentSessionId":"parent","origin":"subagent"}),
            json!({"sessionId":"other","parentSessionId":"elsewhere","origin":"side"}),
            json!({"sessionId":"side","parentSessionId":"parent","origin":"side","running":true}),
        ])?;
        let rows = svc.side_activity_rows("parent")?;
        assert_eq!(rows["sessions"].as_array().unwrap().len(), 1);
        assert_eq!(rows["sessions"][0]["id"], "side");
        assert_eq!(rows["sessions"][0]["state"], "running");
        assert!(svc.side_activity_rows("side").is_err());
        assert!(svc.side_activity_rows("missing").is_err());
        assert!(
            svc.list_side_questions(&json!({"sessionId":"parent"}))
                .await
                .is_err()
        );
        svc.state
            .lock()
            .unwrap()
            .archived_sessions
            .insert("side".into());
        assert_eq!(svc.side_activity_rows("parent")?["sessions"], json!([]));
        Ok(())
    }
}

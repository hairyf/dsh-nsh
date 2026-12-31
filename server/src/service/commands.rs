use super::*;
use tokio::time::{Duration, timeout};

#[cfg(test)]
#[path = "commands_tests.rs"]
mod tests;

impl TranscriptReducer {
    // /clear hides rows in UI copies, never in the log, export or live stream.
    pub(super) fn visible(mut self) -> TranscriptState {
        let end = self.hidden_rows.min(self.state.items.len());
        self.state.items.drain(..end);
        self.state
    }
}

impl DshNshService {
    fn command_view(&self, sid: &str) -> Option<Arc<Mutex<follow::Live>>> {
        self.follow
            .lock()
            .unwrap()
            .as_ref()
            .filter(|f| f.sid == sid)
            .map(|f| f.live.clone())
    }

    pub(super) fn clear_session(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let session = self.session_summary(&sid)?;
        if session.backend == "dsh" {
            let live = self
                .command_view(&sid)
                .ok_or_else(|| anyhow!("session/not-following"))?;
            let mut view = live.lock().unwrap();
            if !view.ready {
                bail!("session/snapshot-pending");
            }
            view.reducer.hidden_rows = view.reducer.state.items.len();
            self.emit(ServerEvent::TranscriptUpdated {
                transcript: view.current().visible(),
            });
        } else {
            let mut reducers = self.reducers.lock().unwrap();
            let r = reducers
                .entry(sid)
                .or_insert_with(|| host::from_summary(&session));
            r.hidden_rows = r.state.items.len();
            self.emit(ServerEvent::TranscriptUpdated {
                transcript: r.clone().visible(),
            });
        }
        Ok(json!({"ok":true}))
    }

    pub(super) async fn record_feedback(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let text = require_str(&params, "text")?;
        if text.trim().is_empty() { bail!("feedback: missing text"); }
        let conn = self.command_host(&sid).await?;
        let args = json!({"request":{"sessionId":sid,"text":text.trim()}});
        let reply = timeout(Duration::from_secs(15), conn.rpc_call("sessionFeedback/record", args))
            .await.map_err(|_| anyhow!("feedback: receipt timed out"))?
            .map_err(|_| anyhow!("feedback: Host request failed"))?;
        if reply["ok"] != true || reply["value"]["recorded"] != true {
            bail!("feedback: not acknowledged");
        }
        Ok(json!({"recorded":true}))
    }

    async fn command_host(&self, sid: &str) -> Result<DshConnection> {
        if self.session_summary(sid)?.backend != "dsh" {
            bail!("session/host-required: this command requires a DSH session");
        }
        self.host_connection().await
    }

    async fn execute_command(&self, sid: &str, line: &str) -> Result<Value> {
        let conn = self.command_host(sid).await?;
        let call = conn.commands_execute(sid, line);
        let response = if line.split_whitespace().next() == Some("/compact") {
            // Host compaction is cancelled when its HTTP request is dropped.
            timeout(Duration::from_secs(30 * 60), call).await??
        } else {
            call.await?
        };
        let result = &response["result"];
        let text = result["text"].as_str();
        if result["kind"] != "success" {
            bail!(
                "commands/execute {line}: {}",
                text.unwrap_or("command failed")
            );
        }
        Ok(json!({
            "ok":true, "sessionId":sid, "commandId":response["commandId"].as_str(), "text":text
        }))
    }

    pub(super) async fn compact_session(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        // Only Host usage events can establish a token count.
        self.execute_command(&sid, "/compact").await
    }

    pub(super) async fn execute_host_command(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let line = require_str(&params, "line")?;
        self.execute_command(&sid, &line).await
    }

    // Follow powers the next refresh; the cached reducer powers local reads.
    // Neither is changed before Host acceptance.
    fn update_command_view(&self, sid: &str, update: impl Fn(&mut TranscriptState)) {
        if let Some(r) = self.reducers.lock().unwrap().get_mut(sid) {
            update(&mut r.state);
        }
        if let Some(live) = self.command_view(sid) {
            let mut view = live.lock().unwrap();
            update(&mut view.reducer.state);
            if view.ready {
                self.emit(ServerEvent::TranscriptUpdated {
                    transcript: view.current().visible(),
                });
            }
        }
    }

    fn update_command_summary(
        &self,
        sid: &str,
        update: impl FnOnce(&mut SessionSummary),
        update_defaults: impl FnOnce(&mut PersistedState),
    ) -> Result<()> {
        let mut state = self.state.lock().unwrap();
        let Some(session) = state.local_sessions.iter_mut().find(|s| s.id == sid) else {
            // The session disappeared while the command was in flight.
            return Ok(());
        };
        update(session);
        let session = session.clone();
        update_defaults(&mut state);
        self.store.save(&state)?;
        self.emit(ServerEvent::SessionUpdated { session });
        Ok(())
    }

    // chat_screen.dart::_applyOwedSetup: persist each acknowledgement before
    // attempting the next pick. A failed permission must never send a prompt.
    pub(super) async fn apply_owed_setup(&self, sid: &str) -> Result<()> {
        let Some(setup) = self.state.lock().unwrap().owed_setups.get(sid).cloned() else {return Ok(())};
        if let Some(preset) = setup.preset {
            self.set_preset(json!({"sessionId":sid,"preset":preset})).await?;
        }
        if let Some(permission) = setup.permission {
            self.set_permission(json!({"sessionId":sid,"permission":permission})).await?;
        }
        if let Some(model) = setup.model {
            let mut params=serde_json::to_value(model)?;
            params["sessionId"]=json!(sid);
            self.select_model(params).await?;
        }
        if let Some(active) = setup.plan_mode {
            self.set_plan_mode(json!({"sessionId":sid,"active":active})).await?;
        }
        Ok(())
    }

    fn settle_pick(state:&mut PersistedState,sid:&str,settle:impl FnOnce(&mut OwedSetup)) {
        if let Some(owed)=state.owed_setups.get_mut(sid){
            settle(owed);
            if *owed==OwedSetup::default(){state.owed_setups.remove(sid);}
        }
    }

    pub(super) async fn select_model(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let provider = require_str(&params, "provider")?;
        let model = require_str(&params, "model")?;
        let mut request = json!({"sessionId":sid,"provider":provider,"model":model});
        if !params["reasoningEffort"].is_null() {
            request["reasoningEffort"] = require_str(&params, "reasoningEffort")?.into();
        }
        let response = self
            .command_host(&sid)
            .await?
            .rpc_call("session/selectModel", json!({"request":request}))
            .await?;
        let selected = &response["selected"];
        let selection = if selected["provider"].is_string() && selected["model"].is_string() {
            selected
        } else {
            &request
        };
        let model = require_str(selection, "model")?;
        let provider = require_str(selection, "provider")?;
        let effort = selection["reasoningEffort"].as_str();
        let save = &response["defaultSave"];
        let default_save = save.as_object().map(|_| {
            let status = match save["status"].as_str() {
                Some(s @ ("saved" | "skipped" | "failed")) => s,
                _ => "unknown",
            };
            json!({"status":status,"code":save["code"].as_str()})
        });
        self.update_command_view(&sid, |tr| {
            tr.model.clone_from(&model);
            tr.effort = effort.unwrap_or_default().to_owned();
        });
        self.update_command_summary(
            &sid,
            |s| {
                s.model = Some(model.clone());
                s.effort = effort.map(str::to_owned);
            },
            |st| {
                Self::settle_pick(st,&sid,|s|s.model=None);
                // An accepted switch does not prove next-session persistence.
                if save["status"] == "saved" {
                    st.settings.default_model.clone_from(&model);
                    st.settings.default_effort = effort.unwrap_or_default().to_owned();
                }
                st.recent_models.retain(|m| m != &model);
                st.recent_models.insert(0, model.clone());
                st.recent_models.truncate(10);
            },
        )?;
        Ok(json!({
            "sessionId":sid,"provider":provider,"model":model,"effort":effort,
            "reasoningEffort":effort,"defaultSave":default_save
        }))
    }

    pub(super) async fn set_permission(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let permission = require_str(&params, "permission")?;
        let mut result = self
            .execute_command(&sid, &format!("/permission {permission}"))
            .await?;
        self.update_command_view(&sid, |tr| tr.permission.clone_from(&permission));
        self.update_command_summary(&sid, |s| s.permission.clone_from(&permission), |st|Self::settle_pick(st,&sid,|s|s.permission=None))?;
        result["permission"] = permission.into();
        Ok(result)
    }

    pub(super) async fn set_preset(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let preset = require_str(&params, "preset")?;
        let response = self
            .command_host(&sid)
            .await?
            .rpc_call(
                "agentPresets/select",
                json!({"agentId":sid,"agentPreset":preset}),
            )
            .await?;
        let preset = response.as_str().unwrap_or(&preset);
        self.update_command_view(&sid, |tr| tr.preset = preset.to_owned());
        self.update_command_summary(&sid, |s| s.preset = preset.to_owned(), |st|Self::settle_pick(st,&sid,|s|s.preset=None))?;
        self.catalog.invalidate_selection();
        Ok(json!({"sessionId":sid,"preset":preset}))
    }

    pub(super) async fn set_plan_mode(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let active = params["active"].as_bool().unwrap_or(true);
        let mut result = self
            .execute_command(&sid, if active { "/plan" } else { "/plan off" })
            .await?;
        self.update_command_view(&sid, |tr| tr.plan_mode = active);
        let mut state = self.state.lock().unwrap();
        if state.owed_setups.get(&sid).is_some_and(|setup| setup.plan_mode.is_some()) {
            Self::settle_pick(&mut state, &sid, |setup| setup.plan_mode = None);
            self.store.save(&state)?;
        }
        result["planMode"] = active.into();
        Ok(result)
    }
}

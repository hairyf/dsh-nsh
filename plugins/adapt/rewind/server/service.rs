use super::*;
use crate::types::MessageRole;
use anyhow::ensure;
use std::sync::Weak;
use tokio::time::{Duration, Instant};

mod files;

const NATIVE: &str = "/api/nsh-rewind";
const UPSTREAM: &str = "/api/dsh-rewind/v1";

pub(super) struct Plan {
    token: String,
    live: Weak<Mutex<follow::Live>>,
    endpoint: &'static str,
    seq: u64,
    head: u64,
    workspace: Option<Workspace>,
    files: Value,
}

#[derive(Clone)]
struct Workspace {
    home: PathBuf,
    session: String,
    message: String,
    cwd: PathBuf,
}

impl Workspace {
    async fn preview(&self) -> Result<Value> {
        let Self {
            home,
            session,
            message,
            cwd,
        } = self.clone();
        tokio::task::spawn_blocking(move || files::preview(&home, &session, &message, &cwd)).await?
    }

    async fn restore(self, preview: Value) -> Result<Value> {
        tokio::task::spawn_blocking(move || {
            files::restore(
                &self.home,
                &self.session,
                &self.message,
                &self.cwd,
                &preview,
            )
        })
        .await?
    }
}

async fn request(
    conn: &DshConnection,
    endpoint: &str,
    operation: &str,
    body: Option<Value>,
) -> Result<Value> {
    let method = if body.is_some() { "POST" } else { "GET" };
    let mut reply = conn
        .http_request(method, &format!("{endpoint}/{operation}"), body)
        .await?;
    if reply["ok"] != true {
        bail!(
            "rewind/{}",
            reply["error"]["code"].as_str().unwrap_or("unavailable")
        );
    }
    Ok(reply["value"].take())
}

async fn endpoint(conn: &DshConnection) -> Result<&'static str> {
    for path in [NATIVE, UPSTREAM] {
        if request(conn, path, "health", None)
            .await
            .is_ok_and(|value| value["contract"] == 1)
        {
            return Ok(path);
        }
    }
    bail!("rewind/unavailable")
}

impl DshNshService {
    pub(super) async fn retract_steering(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let id = require_str(&params, "id")?;
        let _guard = self.lifecycle.lock().await;
        let live = self
            .session_watch(&sid)
            .ok_or_else(|| anyhow!("session/not-following"))?;
        let ids = live.lock().unwrap().inbox.steering_from(&id);
        ensure!(!ids.is_empty(), "session/queue-item-not-found");
        // The next step can claim the batch between removals. Restore the draft
        // only if the Host confirmed removal of the selected message itself.
        for (index, item) in ids.iter().enumerate() {
            self.check_follow(&live)?;
            let result = self
                .update_host_queue(json!({"sessionId":sid,"op":"remove","id":item}))
                .await;
            if let Err(error) = result {
                if index == 0 {
                    return Err(error);
                }
                return Ok(json!({"complete":false}));
            }
        }
        Ok(json!({"complete":true}))
    }

    pub(super) async fn rewind_available(&self) -> Result<Value> {
        Ok(json!(
            endpoint(&self.host_connection().await?).await.is_ok()
        ))
    }

    fn rewind_target(&self, sid: &str, seq: u64) -> Result<Arc<Mutex<follow::Live>>> {
        let live = self
            .session_watch(sid)
            .ok_or_else(|| anyhow!("session/not-following"))?;
        self.check_follow(&live)?;
        {
            let view = live.lock().unwrap();
            let state = &view.reducer.state;
            ensure!(
                state.backend == "dsh"
                    && state.items.iter().any(|row| {
                        row.seq == seq && row.role == MessageRole::User && !row.streaming
                    }),
                "rewind/target-missing"
            );
        }
        Ok(live)
    }

    pub(super) async fn preview_rewind(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let seq = params["seq"]
            .as_u64()
            .ok_or_else(|| anyhow!("rewind/missing-seq"))?;
        let _guard = self.lifecycle.lock().await;
        let live = self.rewind_target(&sid, seq)?;
        let conn = self.host_connection().await?;
        let endpoint = endpoint(&conn).await?;
        let load = || {
            request(
                &conn,
                endpoint,
                "preview",
                Some(json!({"sessionId":sid,"seq":seq})),
            )
        };
        let value = match load().await {
            Err(error) if error.to_string().contains("session-not-found") => {
                self.check_follow(&live)?;
                self.adopt_writer(&conn, &sid).await?;
                load().await?
            }
            result => result?,
        };
        let head = value["headSeq"]
            .as_u64()
            .filter(|head| *head >= seq)
            .ok_or_else(|| anyhow!("rewind/invalid-head"))?;
        let withdraw = &value["withdraw"];
        ensure!(
            withdraw["text"].is_string() && withdraw["attachments"].is_array(),
            "rewind/invalid-prompt"
        );
        // A gateway's cwd belongs to a different machine. Only the local Host
        // can supply paths to this server's snapshot store.
        let workspace = if endpoint == NATIVE
            && self.active_gateway.lock().unwrap().is_none()
            && let Ok(message) = require_str(&value, "messageId")
            && let Ok(cwd) = require_str(&value, "cwd")
        {
            Some(Workspace {
                home: self.dsh_home.clone(),
                session: sid,
                message,
                cwd: PathBuf::from(cwd),
            })
        } else {
            None
        };
        let unavailable = json!({"available":false,"reason":"no-checkpoint"});
        let files = match &workspace {
            Some(local) => local.preview().await.unwrap_or(unavailable),
            None if endpoint == UPSTREAM => value["files"].clone(),
            None => unavailable,
        };
        if files["available"] == true {
            ensure!(
                files["skipped"].is_array()
                    && files["changes"].as_array().is_some_and(|changes| {
                        changes.iter().all(|file| {
                            file["path"].is_string()
                                && matches!(file["action"].as_str(), Some("restore" | "delete"))
                        })
                    }),
                "rewind/invalid-files"
            );
        }
        self.check_follow(&live)?;
        let token = uuid::Uuid::new_v4().to_string();
        let result = json!({"token":token,"withdraw":withdraw,"files":files});
        *self.extensions.rewind_plan.lock().unwrap() = Some(Plan {
            token,
            live: Arc::downgrade(&live),
            endpoint,
            seq,
            head,
            workspace,
            files,
        });
        Ok(result)
    }

    pub(super) async fn commit_rewind(&self, params: Value) -> Result<Value> {
        let sid = require_str(&params, "sessionId")?;
        let token = require_str(&params, "token")?;
        let mode = require_str(&params, "mode")?;
        ensure!(
            matches!(mode.as_str(), "conversation" | "both"),
            "rewind/invalid-mode"
        );
        let _guard = self.lifecycle.lock().await;
        let plan = self
            .extensions
            .rewind_plan
            .lock()
            .unwrap()
            .take_if(|plan| plan.token == token)
            .ok_or_else(|| anyhow!("rewind/preview-expired"))?;
        let live = self.rewind_target(&sid, plan.seq)?;
        ensure!(
            plan.live.ptr_eq(&Arc::downgrade(&live)),
            "session/follow-retired"
        );
        let conn = self.host_connection().await?;
        if mode == "both" {
            ensure!(
                plan.files["available"] == true
                    && plan.files["changes"]
                        .as_array()
                        .is_some_and(|v| !v.is_empty()),
                "rewind/no-files"
            );
            if let Some(workspace) = &plan.workspace {
                ensure!(
                    workspace.preview().await? == plan.files,
                    "rewind/files-changed"
                );
            }
        }
        self.check_follow(&live)?;
        let mut outcome = request(
            &conn,
            plan.endpoint,
            "commit",
            Some(json!({
                "sessionId":sid, "seq":plan.seq, "headSeq":plan.head, "mode":mode,
            })),
        )
        .await?;
        ensure!(
            outcome["conversation"]["rewound"] == true,
            "rewind/unconfirmed"
        );
        // After append, a disk failure must still return the conversation receipt.
        if mode == "both"
            && let Some(workspace) = plan.workspace
        {
            outcome["files"] = workspace
                .restore(plan.files)
                .await
                .unwrap_or_else(|_| json!({"applied":false}));
        }
        let _ = host::wait_for_follow(&live, Instant::now() + Duration::from_secs(2), |view| {
            !view
                .reducer
                .state
                .items
                .iter()
                .any(|row| row.seq == plan.seq)
        })
        .await;
        Ok(outcome)
    }
}

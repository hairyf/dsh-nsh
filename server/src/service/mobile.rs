//! Native-only switches keep the old device live until login and inventory succeed.
use super::*;
use anyhow::ensure;
use std::time::Duration;
use tokio::sync::oneshot;
use tokio::time::{Instant, timeout_at};

mod installed;

const CANCELLED: &str = "mobile/cancelled";

struct Ticket {
    id: String,
    cancel: oneshot::Sender<()>,
    receiver: Option<oneshot::Receiver<()>>,
}

#[derive(Default)]
pub(super) struct Switch {
    pending: Mutex<Option<Ticket>>,
    // A local launch reports progress through the active gateway's supervisor.
    previous: Mutex<Option<RuntimeStatus>>,
}

impl Switch {
    pub(super) fn previous_status(&self) -> Option<RuntimeStatus> {
        self.previous.lock().unwrap().clone()
    }

    fn take(&self, id: &str) -> Option<Ticket> {
        self.pending.lock().unwrap().take_if(|t| t.id == id)
    }
}

impl DshNshService {
    pub fn begin_mobile_switch(&self) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        let (cancel, receiver) = oneshot::channel();
        let ticket = Ticket {
            id: id.clone(),
            cancel,
            receiver: Some(receiver),
        };
        if let Some(previous) = self.mobile_switch.pending.lock().unwrap().replace(ticket) {
            let _ = previous.cancel.send(());
        }
        id
    }

    pub fn cancel_mobile_switch(&self, id: &str) -> bool {
        let Some(ticket) = self.mobile_switch.take(id) else {
            return false;
        };
        let _ = ticket.cancel.send(());
        true
    }

    pub async fn switch_mobile(&self, params: Value) -> Result<Value> {
        let request = self.runtime.logs.request("mobile/switch", &params);
        let result = self.switch_mobile_inner(params).await;
        request.finish(&self.runtime.logs, &result);
        result
    }

    async fn switch_mobile_inner(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "ticket")?;
        let mut cancel = self
            .mobile_switch
            .pending
            .lock()
            .unwrap()
            .as_mut()
            .filter(|t| t.id == id)
            .and_then(|t| t.receiver.take())
            .ok_or_else(|| anyhow!(CANCELLED))?;
        let deadline = Instant::now() + Duration::from_secs(45);
        let _guard = tokio::select! {
            biased;
            _ = &mut cancel => bail!(CANCELLED),
            guard = timeout_at(deadline, self.lifecycle.lock()) => match guard {
                Ok(guard) => guard,
                Err(_) => {
                    self.mobile_switch.take(&id);
                    bail!("mobile/timeout")
                }
            }
        };
        let switching = async {
            if params["local"] == true {
                self.switch_local(params["safeMode"] == true, &id).await
            } else if params["membershipId"].is_string() {
                self.connect_account_locked(&params, None, Some(&id)).await
            } else {
                self.connect_computer_locked(params, Some(&id)).await
            }
        };
        let result = tokio::select! {
            biased;
            Ok(()) = &mut cancel => Err(anyhow!(CANCELLED)),
            result = timeout_at(deadline, switching) => result.unwrap_or_else(|_| Err(anyhow!("mobile/timeout"))),
        };
        if result.is_err()
            && let Some(previous) = self.mobile_switch.previous_status()
        {
            let _ = self.runtime.stop();
            self.runtime.restore_remote_status(previous);
        }
        self.mobile_switch.previous.lock().unwrap().take();
        self.mobile_switch.take(&id);
        result
    }

    async fn switch_local(&self, safe_mode: bool, ticket: &str) -> Result<Value> {
        if !self.local_installed() {
            return Ok(json!({"needsSetup":true}));
        }
        let previous = self.runtime_status();
        if previous.connected && self.active_gateway.lock().unwrap().is_none() {
            return Ok(json!({"status":previous}));
        }
        *self.mobile_switch.previous.lock().unwrap() = Some(previous);
        let launched = self.runtime.ensure_started(safe_mode, |_, _, _| {}).await?;
        self.install_local_connection(&launched, Some(ticket))
            .await?;
        self.runtime.set_connected(true);
        let status = self.runtime.status();
        self.cleanup_after_start(&status);
        self.emit(ServerEvent::RuntimeChanged {
            status: status.clone(),
        });
        Ok(json!({"status":status}))
    }

    pub(super) async fn install_local_connection(
        &self,
        launched: &crate::runtime::LaunchedDsh,
        ticket: Option<&str>,
    ) -> Result<()> {
        let handshake = async {
            let conn =
                DshConnection::connect(&launched.base_url, &launched.launch_token, true).await?;
            let inventory = self
                .initial_inventory(&conn, Duration::from_secs(30))
                .await?;
            Ok((conn, inventory))
        }
        .await;
        let (conn, inventory) = self
            .runtime
            .check_handshake(launched.pid, handshake)
            .await?;
        let mut current = self.connection.write().await;
        let _registry = self.search.registry.lock().await;
        self.publish_inventory(&conn, inventory, ticket, None)?;
        self.active_gateway.lock().unwrap().take();
        self.streams.lock().unwrap().clear();
        self.attach_catalog(conn.clone(), "local");
        *current = Some(conn);
        Ok(())
    }

    // Take the ticket under the same mutex as cancel, then commit without yielding.
    pub(super) fn publish_inventory(
        &self,
        conn: &DshConnection,
        inventory: host::Inventory,
        ticket: Option<&str>,
        computer: Option<&PairedComputer>,
    ) -> Result<()> {
        if let Some(id) = ticket {
            ensure!(self.mobile_switch.take(id).is_some(), CANCELLED);
        }
        let device = computer.map_or("local", |c| c.id.as_str());
        self.install_device_inventory(
            None,
            inventory.sessions["items"].as_array().unwrap(),
            device,
            computer,
            inventory.workspaces.as_ref(),
        )?;
        self.account_feed.clear();
        self.reset_session_watches();
        self.update_search_rows(conn, &inventory.sessions);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::time::timeout;

    #[tokio::test]
    async fn local_start_does_not_lock_the_connection_during_login_or_inventory() {
        use axum::{Json, Router, routing::post};
        let (_home, svc) = host_tests::service();
        let requested = Arc::new(tokio::sync::Notify::new());
        let release = Arc::new(tokio::sync::Notify::new());
        let list = {
            let requested = requested.clone();
            let release = release.clone();
            move |Json(req): Json<Value>| async move {
                requested.notify_one();
                release.notified().await;
                host_tests::response(
                    &req,
                    json!({"ok":true,"value":{"items":[{"sessionId":"local"}]}}),
                )
            }
        };
        let app = Router::new().route("/api/session/list", post(list));
        let task = host_tests::attach(&svc, app).await;
        let launched = crate::runtime::LaunchedDsh {
            base_url: svc.host_connection().await.unwrap().base_url.clone(),
            launch_token: "test".into(),
            pid: 1,
            binary: crate::types::DshBinaryInfo {
                path: "test".into(),
                source: "test".into(),
                version: None,
            },
        };
        let start = svc.install_local_connection(&launched, None);
        tokio::pin!(start);
        tokio::select! {
            _ = requested.notified() => (),
            result = &mut start => panic!("unexpected login response: {result:?}"),
        }
        assert!(svc.connection.try_read().is_ok());
        assert!(svc.session_summary("local").is_err());
        release.notify_one();
        start.await.unwrap();
        assert!(svc.session_summary("local").is_ok());
        task.abort();
    }

    #[test]
    fn switching_devices_drops_stale_membership_on_timeout_or_bad_workspace_data() {
        for baseline in [None, Some(json!({"items":[{"workspaceId":"broken"}]}))] {
            let (_home, svc) = host_tests::service();
            let old = json!({"items":[{"workspaceId":"old", "title":"Old", "path":"/old", "sessionIds":["same"]}], "archivedSessionIds":["same"]});
            let initial = [json!({"sessionId":"same", "projectionValues":{"title":"Private"}})];
            svc.install_device_inventory(None, &initial, "first", None, Some(&old))
                .unwrap();
            let fresh = [json!({"sessionId":"same"})];
            svc.install_device_inventory(None, &fresh, "first", None, baseline.as_ref())
                .unwrap();
            assert_eq!(
                svc.session_summary("same").unwrap().workspace_id.as_deref(),
                Some("old")
            );
            svc.install_device_inventory(None, &fresh, "second", None, baseline.as_ref())
                .unwrap();
            let saved = svc.store.load().unwrap();
            assert_eq!(saved.inventory_device.as_deref(), Some("second"));
            assert_eq!(saved.local_sessions[0].title, "New Session");
            assert!(saved.local_sessions[0].workspace_id.is_none());
            assert!(!saved.local_sessions[0].archived);
            let state = svc.state.lock().unwrap();
            assert!(state.workspaces.is_empty());
            assert!(state.workspace_membership.is_empty());
        }
    }

    #[tokio::test]
    async fn cancelled_inventory_cannot_replace_the_previous_device() {
        let (_home, svc) = host_tests::service();
        let task = host_tests::attach(&svc, axum::Router::new()).await;
        let conn = svc.host_connection().await.unwrap();
        svc.install_device_inventory(
            None,
            &[json!({"sessionId":"previous"})],
            "first",
            None,
            None,
        )
        .unwrap();
        let id = svc.begin_mobile_switch();
        assert!(svc.cancel_mobile_switch(&id));
        let candidate = host::Inventory {
            sessions: json!({"items":[{"sessionId":"late"}]}),
            workspaces: None,
        };
        let result = svc.publish_inventory(&conn, candidate, Some(&id), None);
        assert_eq!(result.unwrap_err().to_string(), CANCELLED);
        assert!(svc.session_summary("previous").is_ok());
        assert!(svc.session_summary("late").is_err());
        assert_eq!(
            svc.store.load().unwrap().inventory_device.as_deref(),
            Some("first")
        );
        task.abort();
    }

    #[tokio::test]
    async fn cancellation_retires_queued_and_stale_switches() {
        let tmp = tempfile::tempdir().unwrap();
        let svc = DshNshService::new(tmp.path().into(), "test".into(), 0).unwrap();
        let _guard = svc.lifecycle.lock().await;
        let first = svc.begin_mobile_switch();
        let waiting = svc.switch_mobile(json!({"ticket":first,"id":"waiting"}));
        tokio::pin!(waiting);
        assert!(
            timeout(Duration::from_millis(5), &mut waiting)
                .await
                .is_err()
        );
        assert!(svc.connection.try_read().is_ok());
        let second = svc.begin_mobile_switch();
        assert!(!svc.cancel_mobile_switch(&first));
        assert_eq!(waiting.await.unwrap_err().to_string(), CANCELLED);
        assert!(svc.cancel_mobile_switch(&second));
        let late = svc
            .switch_mobile(json!({"ticket":second,"local":true}))
            .await;
        assert_eq!(late.unwrap_err().to_string(), CANCELLED);
        assert!(!svc.cancel_mobile_switch(&second));
    }
}

use super::*;
use anyhow::ensure;
use tokio::sync::watch;
use tokio::time::{Duration, timeout};

#[path = "mcp.rs"]
mod mcp;

const WATCH: &str = "connectorAccounts/watch";
const REQUEST_LIMIT: Duration = Duration::from_secs(15);
const IDLE_LIMIT: Duration = Duration::from_secs(45);

#[cfg(test)]
#[path = "host_tests.rs"]
mod host_tests;

// Each new Host subscription refreshes every account. Keep the mux open between
// page reads so the initial checking frame can advance to the settled state.
pub(super) struct Watch {
    owner: DshConnection,
    lease: watch::Sender<()>,
    latest: watch::Receiver<Option<Value>>,
}

impl Watch {
    fn open(owner: DshConnection) -> Self {
        let (lease, mut reads) = watch::channel(());
        let (updates, latest) = watch::channel(None);
        let conn = owner.clone();
        tokio::spawn(async move {
            let idle =
                async { while let Ok(Ok(())) = timeout(IDLE_LIMIT, reads.changed()).await {} };
            let stream = remote_stream::consume(&conn, "accounts", WATCH, json!({}), |frame| {
                ensure!(frame["accounts"].is_array(), "invalid account view");
                updates.send_replace(Some(frame));
                Ok(false)
            });
            tokio::select! {
                _ = idle => (),
                _ = stream => (),
            }
            updates.send_replace(None);
        });
        Self {
            owner,
            lease,
            latest,
        }
    }

    fn belongs_to(&self, conn: &DshConnection) -> bool {
        self.owner.same_host(conn)
    }
}

impl DshNshService {
    async fn watch_connector_accounts(&self, id: String) -> Result<Value> {
        let watches = &self.extensions.connector_accounts;
        let mut latest = {
            let connection = self.connection.read().await;
            let conn = connection
                .as_ref()
                .ok_or_else(|| anyhow!("runtime/not-connected"))?;
            let mut slots = watches.lock().unwrap();
            slots.retain(|_, entry| entry.belongs_to(conn) && !entry.lease.is_closed());
            let entry = slots
                .entry(id.clone())
                .or_insert_with(|| Watch::open(conn.clone()));
            entry.lease.send_replace(());
            entry.latest.clone()
        };
        let snapshot = timeout(REQUEST_LIMIT, latest.wait_for(Option::is_some))
            .await
            .ok()
            .and_then(Result::ok)
            .and_then(|view| view.clone());
        // A close, replacement or device switch may have raced the first frame.
        let connection = self.connection.read().await;
        let mut slots = watches.lock().unwrap();
        let current = slots
            .get(&id)
            .filter(|entry| entry.latest.same_channel(&latest));
        let Some(entry) = current else {
            bail!("{WATCH}: closed")
        };
        if let Some(value) = snapshot
            && connection
                .as_ref()
                .is_some_and(|conn| entry.belongs_to(conn))
        {
            return Ok(value);
        }
        slots.remove(&id);
        bail!("{WATCH}: account stream unavailable")
    }

    pub(super) async fn connector_accounts(&self, action: &str, params: &Value) -> Result<Value> {
        let args = match action {
            WATCH => {
                return self
                    .watch_connector_accounts(require_str(params, "subscription")?)
                    .await;
            }
            "connectorAccounts/close" => {
                let id = require_str(params, "subscription")?;
                self.extensions
                    .connector_accounts
                    .lock()
                    .unwrap()
                    .remove(&id);
                return Ok(Value::Null);
            }
            "connectorAccounts/start" => json!({
                "key": require_str(params, "key")?, "operation": require_str(params, "operation")?,
            }),
            "connectorAccounts/cancel" => json!({
                "key": require_str(params, "key")?, "id": require_str(params, "id")?,
            }),
            _ => bail!("unknown dispatch action: {action}"),
        };
        let conn = self.host_connection().await?;
        let result = timeout(REQUEST_LIMIT, conn.rpc_call(action, args)).await??;
        let _lease = self.current_connection(&conn).await?;
        if action == "connectorAccounts/start" {
            ensure!(result.is_string(), "{action}: missing operation id");
            return Ok(result);
        }
        Ok(Value::Null)
    }
}

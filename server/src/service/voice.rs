use super::*;
use crate::types::MessageRole;
use std::time::Duration;
use tokio::{sync::oneshot, time::timeout};
use uuid::Uuid;

// One dedicated mux per segment. Dropping its receiver closes the socket, so
// cancellation also interrupts a pending connect or a silent provider.
type Key = (usize, Uuid);
static PENDING: Mutex<BTreeMap<Key, Option<oneshot::Sender<()>>>> = Mutex::new(BTreeMap::new());
struct Pending(Key);
impl Drop for Pending {
    fn drop(&mut self) {
        PENDING.lock().unwrap().remove(&self.0);
    }
}

async fn synthesize(conn: &DshConnection, request: Value) -> Result<Value> {
    let (tx, mut rx) = conn.open_mux().await?;
    let id = Uuid::new_v4().to_string();
    tx.send(json!({"type":"open", "streamId":id, "endpoint":"readAloud/synthesize",
        "payload":{"args":{"request":request}}}))?;
    let mut audio = Vec::new();
    let mut bytes = 0;
    while let Some(frame) = rx.recv().await {
        if frame.stream_id != id { continue; }
        match frame.kind.as_str() {
            "item" => {
                let value = frame.value.unwrap_or_default();
                let pcm = require_str(&value, "pcm")?;
                bytes += pcm.len();
                if bytes > 16 * 1024 * 1024 || audio.len() >= 2000 {
                    bail!("readAloud: audio limit exceeded");
                }
                audio.push(Value::String(pcm));
            }
            "end" if !audio.is_empty() => return Ok(Value::Array(audio)),
            _ => bail!("readAloud: synthesis failed"),
        }
    }
    bail!("readAloud: disconnected")
}

impl DshNshService {
    pub(super) async fn voice_action(&self, action: &str, params: Value) -> Result<Value> {
        let key = || -> Result<Key> {
            Ok((Arc::as_ptr(&self.runtime) as usize, Uuid::parse_str(&require_str(&params, "requestId")?)?))
        };
        if action == "voice/stop" {
            let key = key()?;
            let mut pending = PENDING.lock().unwrap();
            // Keep the key reserved until the future exits.
            let sender = pending.get_mut(&key).and_then(Option::take);
            return Ok(json!(sender.is_some_and(|tx| tx.send(()).is_ok())));
        }
        let sid = require_str(&params, "sessionId")?;
        let id = require_str(&params, "messageId")?;
        let live = self.follow.lock().unwrap().as_ref().filter(|f| f.sid == sid)
            .map(|f| f.live.clone()).ok_or_else(|| anyhow!("session/not-following"))?;
        if !live.lock().unwrap().reducer.state.items.iter().any(|row| {
            row.role == MessageRole::Assistant && !row.streaming && row.feedback_message_id.as_deref() == Some(id.as_str())
        }) { bail!("readAloud: missing finalized reply"); }
        let conn = self.host_connection().await?;
        self.check_follow(&live)?;
        let mut target = json!({"sessionId":sid,"messageId":id});
        let response = match action {
            "voice/plan" => timeout(Duration::from_secs(20), conn.rpc_call("readAloud/plan", json!({"target":target}))).await??,
            "voice/segment" => {
                // Only the plugin looks up text and validates the planned range.
                for field in ["seq", "start", "end"] {
                    target[field] = json!(params[field].as_u64().ok_or_else(|| anyhow!("readAloud: invalid segment"))?);
                }
                target["voice"] = json!(require_str(&params, "voice")?);
                let key = key()?;
                let (tx, cancel) = oneshot::channel();
                {
                    let mut pending = PENDING.lock().unwrap();
                    if pending.contains_key(&key) { bail!("readAloud: duplicate request"); }
                    pending.insert(key, Some(tx));
                }
                let _guard = Pending(key);
                tokio::select! {
                    _ = cancel => bail!("readAloud: stopped"),
                    result = timeout(Duration::from_secs(90), synthesize(&conn, target)) => result??,
                }
            }
            _ => bail!("voice: unknown action"),
        };
        self.check_follow(&live)?;
        Ok(response)
    }
}

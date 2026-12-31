#[cfg(any(
    target_os = "windows",
    target_os = "linux",
    target_os = "macos",
    target_os = "ios",
    target_os = "android"
))]
mod capture;
#[cfg(any(
    target_os = "windows",
    target_os = "linux",
    target_os = "macos",
    target_os = "ios",
    target_os = "android"
))]
pub(super) mod duplex;
#[cfg(target_os = "ios")]
mod ios;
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

async fn synthesize(conn: &DshConnection, endpoint: &str, request: Value) -> Result<Value> {
    let (tx, mut rx) = conn.open_mux().await?;
    let id = Uuid::new_v4().to_string();
    tx.send(json!({"type":"open", "streamId":id, "endpoint":endpoint,
        "payload":{"args":if endpoint == "readAloud/follow" {json!({})} else {json!({"request":request})}}}))?;
    let mut audio = Vec::new();
    let mut bytes = 0;
    while let Some(frame) = rx.recv().await {
        if frame.stream_id != id {
            continue;
        }
        match frame.kind.as_str() {
            "item" => {
                let value = frame.value.unwrap_or_default();
                if endpoint == "readAloud/follow" {
                    return Ok(value);
                }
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
    async fn play(&self, action: &str, params: Value, key: Key) -> Result<Value> {
        let (tx, cancel) = oneshot::channel();
        {
            let mut pending = PENDING.lock().unwrap();
            if pending.contains_key(&key) {
                bail!("readAloud: duplicate request");
            }
            pending.insert(key, Some(tx));
        }
        let _guard = Pending(key);
        tokio::select! {
            biased;
            _ = cancel => bail!("readAloud: stopped"),
            result = timeout(Duration::from_secs(90), self.remote_voice(action, params)) => result?,
        }
    }
    pub(super) async fn voice_action(&self, action: &str, params: Value) -> Result<Value> {
        let key = || -> Result<Key> {
            Ok((
                Arc::as_ptr(&self.runtime) as usize,
                Uuid::parse_str(&require_str(&params, "requestId")?)?,
            ))
        };
        if action == "voice/stop" {
            let key = key()?;
            let mut pending = PENDING.lock().unwrap();
            // Keep the key reserved until the future exits.
            let sender = pending.get_mut(&key).and_then(Option::take);
            return Ok(json!(sender.is_some_and(|tx| tx.send(()).is_ok())));
        }
        #[cfg(any(
            target_os = "windows",
            target_os = "linux",
            target_os = "macos",
            target_os = "ios",
            target_os = "android"
        ))]
        match action {
            #[cfg(target_os = "ios")]
            "voice/requestInput" => {
                let opening = capture::Opening::reserve(key()?)?;
                return Ok(json!(ios::request().await && opening.active()));
            }
            #[cfg(target_os = "android")]
            "voice/requestInput" => return Ok(json!(capture::request_input(key()?).await?)),
            "voice/inputAvailable" => return Ok(json!(capture::available())),
            "voice/start" => {
                let id = key()?;
                let opening = capture::Opening::reserve(id)?;
                let conn = self.host_connection().await?;
                capture::start(&opening, params, conn)?;
                return Ok(json!(true));
            }
            "voice/level" => return capture::level(key()?),
            "voice/finish" => return capture::finish(key()?).await,
            "voice/cancel" => {
                capture::cancel(key()?);
                return Ok(Value::Null);
            }
            _ => {}
        }
        #[cfg(not(any(
            target_os = "windows",
            target_os = "linux",
            target_os = "macos",
            target_os = "ios",
            target_os = "android"
        )))]
        match action {
            "voice/inputAvailable" | "voice/requestInput" => return Ok(json!(false)),
            "voice/cancel" => return Ok(Value::Null),
            "voice/start" | "voice/level" | "voice/finish" => bail!("Local microphone unavailable"),
            _ => {}
        }
        if matches!(action, "voice/sample" | "voice/segment") {
            // Register before waiting for the host, so stop also cancels connection setup.
            let id = key()?;
            return self.play(action, params, id).await;
        }
        self.remote_voice(action, params).await
    }

    async fn remote_voice(&self, action: &str, params: Value) -> Result<Value> {
        let conn = self.host_connection().await?;
        match action {
            "voice/status" => return timeout(Duration::from_secs(10), synthesize(&conn, "readAloud/follow", Value::Null)).await?,
            "voice/configure" => return conn.rpc_call("readAloud/configure", json!({"selection":{"voice":require_str(&params,"voice")?}})).await,
            "voice/sample" => return synthesize(&conn,"readAloud/sample",json!({"voice":require_str(&params,"voice")?,"language":require_str(&params,"language")?})).await,
            "voice/catalog" => return conn.rpc_call("speech/catalog",json!({})).await,
            "voice/select" => return conn.rpc_call("speech/configure",json!({"patch":params})).await,
            "voice/prepare" => return conn.rpc_call("speech/prepare",params).await,
            "voice/cancelPreparation" => return conn.rpc_call("speech/cancelPreparation",params).await,
            _ => {}
        }
        let sid = require_str(&params, "sessionId")?;
        let id = require_str(&params, "messageId")?;
        let live = self
            .follow
            .lock()
            .unwrap()
            .as_ref()
            .filter(|f| f.sid == sid)
            .map(|f| f.live.clone())
            .ok_or_else(|| anyhow!("session/not-following"))?;
        if !live.lock().unwrap().reducer.state.items.iter().any(|row| {
            row.role == MessageRole::Assistant
                && !row.streaming
                && row.feedback_message_id.as_deref() == Some(id.as_str())
        }) {
            bail!("readAloud: missing finalized reply");
        }
        self.check_follow(&live)?;
        let mut target = json!({"sessionId":sid,"messageId":id});
        let response = match action {
            "voice/plan" => {
                timeout(
                    Duration::from_secs(20),
                    conn.rpc_call("readAloud/plan", json!({"target":target})),
                )
                .await??
            }
            "voice/segment" => {
                // Only the plugin looks up text and validates the planned range.
                for field in ["seq", "start", "end"] {
                    target[field] = json!(
                        params[field]
                            .as_u64()
                            .ok_or_else(|| anyhow!("readAloud: invalid segment"))?
                    );
                }
                target["voice"] = json!(require_str(&params, "voice")?);
                synthesize(&conn, "readAloud/synthesize", target).await?
            }
            _ => bail!("voice: unknown action"),
        };
        self.check_follow(&live)?;
        Ok(response)
    }
}

#[tokio::test]
async fn speech_selection_uses_named_patch_and_accepts_void_success() {
    use axum::{
        Json, Router,
        routing::{get, post},
    };
    let app = Router::new()
        .route(
            "/",
            get(|| async {
                (
                    axum::http::StatusCode::SEE_OTHER,
                    [("set-cookie", "dsh-auth-test=local; Path=/")],
                )
            }),
        )
        .route(
            "/api/speech/configure",
            post(|Json(req): Json<Value>| async move {
                assert_eq!(req["method"], "speech/configure");
                let args = &req["payload"]["args"];
                let result = if *args == json!({"patch":{"providerId":"sensevoice-local"}})
                    || *args == json!({"patch":{"language":"zh"}})
                {
                    json!({"ok":true})
                } else {
                    json!({"ok":false,"error":{"message":"Speech provider is unavailable"}})
                };
                Json(json!({"rpcId":req["rpcId"],"result":result}))
            }),
        );
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = socket.local_addr().unwrap();
    let host = tokio::spawn(async move { axum::serve(socket, app).await.unwrap() });
    let home = tempfile::tempdir().unwrap();
    let service = DshNshService::new(home.path().to_owned(), "test".into(), 4820).unwrap();
    *service.connection.write().await = Some(
        DshConnection::connect(&format!("http://{address}"), "test", true)
            .await
            .unwrap(),
    );
    for patch in [
        json!({"providerId":"sensevoice-local"}),
        json!({"language":"zh"}),
    ] {
        assert_eq!(
            service.dispatch("voice/select", patch).await.unwrap(),
            Value::Null
        );
    }
    let error = service
        .dispatch("voice/select", json!({"providerId":"missing"}))
        .await
        .unwrap_err();
    assert!(error.to_string().contains("Speech provider is unavailable"));
    host.abort();
}

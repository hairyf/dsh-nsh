use super::{DshConnection, DshNshService, require_str};
use anyhow::{Result, anyhow, bail, ensure};
use serde_json::{Value, json};
use std::sync::Arc;
use tokio::sync::{Mutex, mpsc, watch};
use tokio::time::{Duration, Instant, timeout};
use uuid::Uuid;

pub(super) async fn watch_snapshot(
    conn: &DshConnection,
    endpoint: &str,
    optional: bool,
) -> Result<Option<Value>> {
    let (tx, mut rx) = conn.open_mux().await?;
    let open = |name: &str| -> Result<String> {
        let stream = Uuid::new_v4().to_string();
        tx.send(json!({"type":"open", "streamId":stream, "endpoint":name, "payload":{"args":{}}}))?;
        Ok(stream)
    };
    let events = open("$events")?;
    let mut watch = None;
    while let Some(frame) = rx.recv().await {
        let is_watch = watch.as_ref() == Some(&frame.stream_id);
        if !is_watch && frame.stream_id != events {
            continue;
        }
        if frame.kind != "item" {
            let error = frame.error.unwrap_or_default();
            let code = error["code"].as_str().unwrap_or("stream ended");
            if is_watch
                && optional
                && code == "gateway/invocation-unavailable"
                && error["details"]["endpoint"] == endpoint
            {
                return Ok(None);
            }
            bail!(
                "{endpoint}: {code}: {}",
                error["message"].as_str().unwrap_or("no snapshot")
            );
        }
        let value = frame.value.unwrap_or_default();
        if !is_watch {
            if watch.is_none() {
                ensure!(value["type"] == "ready", "{endpoint}: expected Host ready");
                watch = Some(open(endpoint)?);
            }
            continue;
        }
        // This dedicated mux has no further subscribers. Let the writer drain
        // cancel before dropping the reader (which would abort an idle socket).
        let _ = tx.send(json!({"type":"cancel", "streamId":frame.stream_id}));
        drop(tx);
        while rx.recv().await.is_some() {}
        return Ok(Some(value));
    }
    bail!("{endpoint}: disconnected before snapshot")
}

const IDLE_LIMIT: Duration = Duration::from_secs(45);

// Dispatch has a request/reply transport. Each caller leases a private Host mux and
// keeps one asynchronous read outstanding. Removing the lease also wakes that read.
pub(super) struct Subscription {
    receiver: Arc<Mutex<mpsc::Receiver<Result<Value>>>>,
    alive: watch::Sender<Instant>,
}

impl Subscription {
    fn start(conn: DshConnection, id: String, method: String, args: Value) -> Self {
        let (tx, rx) = mpsc::channel(16);
        let (alive, mut reads) = watch::channel(Instant::now());
        tokio::spawn(async move {
            let idle =
                async { while let Ok(Ok(())) = timeout(IDLE_LIMIT, reads.changed()).await {} };
            tokio::select! {
                _ = idle => (),
                result = forward(conn, &id, &method, args, &tx) => {
                    if let Err(error) = result {
                        let _ = tx.try_send(Err(error));
                    }
                }
            }
        });
        Self {
            receiver: Arc::new(Mutex::new(rx)),
            alive,
        }
    }
}

async fn forward(
    conn: DshConnection,
    id: &str,
    method: &str,
    args: Value,
    output: &mpsc::Sender<Result<Value>>,
) -> Result<()> {
    consume(&conn, id, method, args, |item| {
        output
            .try_send(Ok(item))
            .map_err(|_| anyhow!("{method}: slow reader"))?;
        Ok(false)
    })
    .await
}

pub(super) async fn consume(
    conn: &DshConnection,
    id: &str,
    method: &str,
    args: Value,
    mut finished: impl FnMut(Value) -> Result<bool>,
) -> Result<()> {
    let (tx, mut rx) = timeout(Duration::from_secs(15), conn.open_mux()).await??;
    tx.send(
        json!({"type":"open", "streamId":"events", "endpoint":"$events", "payload":{"args":{}}}),
    )?;
    let ready = timeout(Duration::from_secs(15), rx.recv())
        .await?
        .ok_or_else(|| anyhow!("{method}: disconnected"))?
        .value;
    ensure!(
        ready.as_ref().is_some_and(|value| value["type"] == "ready"),
        "{method}: expected Host ready"
    );
    tx.send(json!({"type":"open", "streamId":id, "endpoint":method, "payload":{"args":args}}))?;
    while let Some(frame) = rx.recv().await {
        if frame.stream_id != id {
            continue;
        }
        if frame.kind != "item" {
            let error = frame.error.unwrap_or_default();
            bail!(
                "{method}: {}: {}",
                error["code"].as_str().unwrap_or("stream ended"),
                error["message"].as_str().unwrap_or("")
            );
        }
        if finished(frame.value.unwrap_or_default())? {
            return Ok(());
        }
    }
    bail!("{method}: disconnected")
}

impl DshNshService {
    pub(super) async fn open_stream(&self, mut params: Value) -> Result<Value> {
        let method = require_str(&params, "method")?;
        ensure!(params["args"].is_object(), "missing stream arguments");
        let connection = self.connection.read().await;
        let conn = connection
            .as_ref()
            .ok_or_else(|| anyhow!("DSH runtime is not connected"))?;
        let id = Uuid::new_v4().to_string();
        let mut streams = self.streams.lock().unwrap();
        // Keep terminal messages available until the owner reads them or its lease expires.
        streams.retain(|_, stream| stream.alive.borrow().elapsed() < IDLE_LIMIT);
        streams.insert(
            id.clone(),
            Subscription::start(conn.clone(), id.clone(), method, params["args"].take()),
        );
        Ok(Value::String(id))
    }

    pub(super) async fn read_stream(&self, params: Value) -> Result<Value> {
        let id = require_str(&params, "id")?;
        let reader = {
            let streams = self.streams.lock().unwrap();
            let stream = streams.get(&id).ok_or_else(|| anyhow!("stream closed"))?;
            stream.alive.send_replace(Instant::now());
            stream.receiver.clone()
        };
        let mut rx = reader
            .try_lock()
            .map_err(|_| anyhow!("stream read already pending"))?;
        let mut items = Vec::new();
        if let Ok(result) = timeout(Duration::from_secs(12), rx.recv()).await {
            items.push(result.ok_or_else(|| anyhow!("stream closed"))??);
        }
        ensure!(
            self.streams.lock().unwrap().contains_key(&id),
            "stream closed"
        );
        Ok(json!({"items":items}))
    }
}

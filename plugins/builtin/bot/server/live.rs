//! DS Bot v0.5.0-alpha.5 live-realtime relay. Only a one-use relay ticket ever
//! leaves the selected DSH host. Microphone and speaker live on this client.
use super::*;
use crate::connection::validate_loopback_base;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use speech::duplex::Duplex;
use std::time::{Duration, Instant};
use tokio::{net::TcpStream, sync::mpsc, task::JoinHandle, time::timeout};
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream,
    tungstenite::{Message, client::IntoClientRequest, protocol::WebSocketConfig},
};
use uuid::Uuid;

const RELAY: &str = "/api/bot/live-realtime-ws";
type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;
type Output = Arc<Mutex<Snapshot>>;

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Engine {
    OpenAi,
    Gemini,
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum InputMode {
    Ptt,
    Vad,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Start {
    session_id: String,
    engine: Engine,
    input_mode: InputMode,
    voice: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Control {
    Mute,
    Unmute,
    Press,
    Release,
    Interrupt,
}

struct Snapshot {
    last_poll: Instant,
    phase: &'static str,
    peak: f32,
    error: Option<String>,
    transcript: Option<String>,
    reply: Option<String>,
}

impl Snapshot {
    fn new() -> Self {
        Self {
            last_poll: Instant::now(),
            phase: "connecting",
            peak: 0.,
            error: None,
            transcript: None,
            reply: None,
        }
    }

    fn poll(&mut self) -> Result<Value> {
        if let Some(error) = &self.error {
            bail!("{error}");
        }
        self.last_poll = Instant::now();
        let mut data = json!({"peak": std::mem::take(&mut self.peak), "phase": self.phase});
        if let Some(text) = self.transcript.take() {
            data["transcript"] = text.into()
        }
        if let Some(text) = self.reply.take() {
            data["reply"] = text.into()
        }
        Ok(data)
    }
}

pub(super) struct Call {
    id: Uuid,
    output: Output,
    controls: mpsc::Sender<Control>,
    task: JoinHandle<()>,
}

impl Drop for Call {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl DshNshService {
    pub(super) async fn live_voice(&self, action: &str, params: Value) -> Result<Value> {
        let id = Uuid::parse_str(&require_str(&params, "requestId")?)?;
        if action == "voice/liveStart" {
            let request: Start = serde_json::from_value(params)?;
            if request.session_id.trim().is_empty()
                || request.session_id.len() > 512
                || request.voice.len() > 100
            {
                bail!("Invalid live voice request");
            }
            // A device swap obtains the write lock before clearing all extension watches.
            let guard = self
                .connection
                .try_read()
                .map_err(|_| anyhow!("Device changing"))?;
            let conn = guard
                .clone()
                .ok_or_else(|| anyhow!("DSH is not connected"))?;
            let mut slot = self.extensions.live_call.lock().unwrap();
            if slot.as_ref().is_some_and(|call| !call.task.is_finished()) {
                bail!("Live voice busy");
            }
            let (controls, receiver) = mpsc::channel(16);
            let output = Arc::new(Mutex::new(Snapshot::new()));
            let state = output.clone();
            let owner = Arc::as_ptr(&self.runtime) as usize;
            let task = tokio::spawn(async move {
                let run = run_call(conn, owner, request, receiver, &state);
                let result = tokio::select! {
                    answer = run => answer,
                    _ = client_lost(&state) => Err(anyhow!("Live voice client disconnected")),
                };
                if let Err(e) = result {
                    state.lock().unwrap().error = Some(e.to_string())
                }
            });
            *slot = Some(Call {
                id,
                output,
                controls,
                task,
            });
            return Ok(json!(true));
        }
        if action == "voice/liveStop" {
            let closing = self
                .extensions
                .live_call
                .lock()
                .unwrap()
                .take_if(|call| call.id == id);
            if let Some(mut call) = closing {
                call.task.abort();
                let _ = (&mut call.task).await;
            }
            return Ok(Value::Null);
        }
        let slot = self.extensions.live_call.lock().unwrap();
        let call = slot
            .as_ref()
            .filter(|call| call.id == id)
            .ok_or_else(|| anyhow!("Live voice inactive"))?;
        match action {
            "voice/livePoll" => {
                let mut state = call.output.lock().unwrap();
                if call.task.is_finished() && state.error.is_none() {
                    bail!("Live voice disconnected");
                }
                state.poll()
            }
            "voice/liveControl" => {
                let control = serde_json::from_value(params["action"].clone())?;
                call.controls
                    .try_send(control)
                    .map_err(|_| anyhow!("Live voice unavailable"))?;
                Ok(json!(true))
            }
            _ => bail!("Unknown live voice operation"),
        }
    }
}

async fn client_lost(output: &Output) {
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        if output.lock().unwrap().last_poll.elapsed() >= Duration::from_secs(3) {
            return;
        }
    }
}

async fn connect(conn: &DshConnection, start: &Start) -> Result<Socket> {
    let provider = if start.engine == Engine::OpenAi {
        "openai"
    } else {
        "gemini"
    };
    let body = json!({"endpoint":"live-realtime-session", "payload":{
        "provider":provider,"sessionId":start.session_id,"voice":start.voice,"transport":"ws"
    }});
    let response = conn
        .http_request("POST", "/api/bot", Some(body))
        .await
        .map_err(|_| anyhow!("Live voice session unavailable"))?;
    let session = &response["value"];
    if response["ok"] != true
        || session["provider"] != provider
        || session["transport"] != "ws"
        || session["relayPath"] != RELAY
    {
        bail!("DS Bot live voice relay unavailable or access denied");
    }
    let ticket = require_str(session, "ticket")?;
    let mut url = validate_loopback_base(&conn.base_url)?;
    let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
    url.set_scheme(scheme)
        .map_err(|_| anyhow!("Invalid relay protocol"))?;
    url.set_path(RELAY);
    url.set_query(None);
    url.set_fragment(None);
    url.query_pairs_mut().append_pair("ticket", &ticket);
    let mut request = url
        .as_str()
        .into_client_request()
        .map_err(|_| anyhow!("Invalid voice relay address"))?;
    request.headers_mut().insert("Cookie", conn.cookie.parse()?);
    let config = WebSocketConfig::default().max_message_size(Some(4 * 1024 * 1024));
    let (mut socket, _) = tokio_tungstenite::connect_async_with_config(request, Some(config), true)
        .await
        .map_err(|_| anyhow!("DS Bot live voice connection failed"))?;
    send(&mut socket, setup(session, start.engine, start.input_mode)).await?;
    loop {
        let event = next(&mut socket).await?;
        if event["type"] == "session.updated" || event["setupComplete"].is_object() {
            return Ok(socket);
        }
    }
}

fn setup(session: &Value, engine: Engine, mode: InputMode) -> Value {
    // The relay's default prompt assumes a client with automatic tool dispatch.
    // NSH users explicitly add a transcript to the current draft and send it.
    let instructions = "You are the DS Bot voice assistant. Keep spoken replies natural and concise. Tools and workspace access are unavailable in this conversation. If work is requested, ask the user to add the transcript to their draft and send it. Never claim to have performed any actions.";
    let voice = &session["voice"];
    if engine == Engine::Gemini {
        let mut setup = json!({
            "model": session["model"],
            "generationConfig": {"responseModalities":["AUDIO"],"speechConfig":{"voiceConfig":{"prebuiltVoiceConfig":{"voiceName":voice}}}},
            "inputAudioTranscription":{},"outputAudioTranscription":{},
            "systemInstruction":{"parts":[{"text":instructions}]}
        });
        if mode == InputMode::Ptt {
            setup["realtimeInputConfig"] = json!({"automaticActivityDetection":{"disabled":true}});
        }
        return json!({"setup":setup});
    }
    let detection = (mode == InputMode::Vad)
        .then(|| json!({"type":"server_vad","create_response":true,"interrupt_response":true}));
    let transcription = json!({"model":"gpt-4o-mini-transcribe"});
    let session = if session["protocol"] == "beta" {
        json!({"instructions":instructions,"voice":voice,"input_audio_format":"pcm16","output_audio_format":"pcm16",
            "turn_detection":detection,"input_audio_transcription":transcription})
    } else {
        let format = json!({"type":"audio/pcm","rate":24000});
        json!({"type":"realtime","instructions":instructions,"audio":{
            "input":{"format":format,"transcription":transcription,"turn_detection":detection},
            "output":{"format":format,"voice":voice}
        }})
    };
    json!({"type":"session.update","session":session})
}

async fn send(socket: &mut Socket, data: Value) -> Result<()> {
    timeout(
        Duration::from_secs(3),
        socket.send(Message::Text(data.to_string().into())),
    )
    .await
    .map_err(|_| anyhow!("Live voice send timed out"))?
    .map_err(|_| anyhow!("Live voice send failed"))
}

async fn next(socket: &mut Socket) -> Result<Value> {
    loop {
        let frame = socket
            .next()
            .await
            .transpose()
            .map_err(|_| anyhow!("Live voice connection failed"))?;
        let event: Value = match frame {
            Some(message @ (Message::Text(_) | Message::Binary(_))) => {
                serde_json::from_slice(&message.into_data())?
            }
            None | Some(Message::Close(_)) => bail!("Live voice connection closed"),
            _ => continue,
        };
        if event["type"] == "error" || !event["error"].is_null() {
            bail!("Live voice provider rejected the request");
        }
        return Ok(event);
    }
}

#[path = "live/stream.rs"]
mod stream;
use stream::run_call;
#[cfg(test)]
#[path = "live/tests.rs"]
mod tests;

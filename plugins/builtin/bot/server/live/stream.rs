use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};

pub(super) async fn run_call(
    conn: DshConnection,
    owner: usize,
    start: Start,
    mut controls: mpsc::Receiver<Control>,
    output: &Output,
) -> Result<()> {
    let rate = if start.engine == Engine::OpenAi {
        24_000
    } else {
        16_000
    };
    let mut socket = timeout(Duration::from_secs(30), connect(&conn, &start))
        .await
        .map_err(|_| anyhow!("Live voice connection timed out"))??;
    let audio = Duplex::open(owner, rate).await?;
    let mut turn = Turn {
        ptt: start.input_mode == InputMode::Ptt,
        ..Default::default()
    };
    let mut tick = tokio::time::interval(Duration::from_millis(40));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    audio.record(!turn.ptt);
    loop {
        tokio::select! {
            biased;
            command = controls.recv() => {
                let Some(command) = command else { return Ok(()) };
                if matches!(command, Control::Release) && turn.pressed {
                    turn.flush(&audio, &mut socket, start.engine, output).await?;
                }
                if matches!(command, Control::Mute | Control::Interrupt | Control::Press) { audio.interrupt(); }
                let frames = turn.control(start.engine, command);
                audio.record(!turn.muted && (!turn.ptt || turn.pressed));
                for frame in frames { send(&mut socket, frame).await?; }
            }
            _ = tick.tick() => turn.flush(&audio, &mut socket, start.engine, output).await?,
            result = next(&mut socket) => {
                let event = result?;
                turn.handle(&event, &audio, output)?;
            }
        }
    }
}

#[derive(Default)]
struct Turn {
    ptt: bool,
    pressed: bool,
    muted: bool,
    interrupted: bool,
    responding: bool,
    pending: bool,
    sent: usize,
    transcript: String,
    reply: String,
}

impl Turn {
    fn phase(&self, playing: bool) -> &'static str {
        if self.muted {
            "muted"
        } else if playing {
            "speaking"
        } else if self.pending && !self.interrupted {
            "thinking"
        } else if self.ptt && !self.pressed {
            "idle"
        } else {
            "listening"
        }
    }

    async fn flush(
        &mut self,
        audio: &Duplex,
        socket: &mut Socket,
        engine: Engine,
        output: &Output,
    ) -> Result<()> {
        let (pcm, peak, playing) = audio.read()?;
        {
            let mut state = output.lock().unwrap();
            state.phase = self.phase(playing);
            state.peak = if self.muted { 0. } else { state.peak.max(peak) };
        }
        if pcm.is_empty() || self.muted || (self.ptt && !self.pressed) {
            return Ok(());
        }
        self.sent += pcm.len();
        let data = STANDARD.encode(pcm);
        let event = match engine {
            Engine::OpenAi => json!({"type":"input_audio_buffer.append", "audio":data}),
            Engine::Gemini => {
                json!({"realtimeInput":{"mediaChunks":[{"mimeType":"audio/pcm;rate=16000","data":data}]}})
            }
        };
        send(socket, event).await
    }

    fn control(&mut self, engine: Engine, command: Control) -> Vec<Value> {
        let mut frames = Vec::new();
        let openai = engine == Engine::OpenAi;
        if matches!(command, Control::Mute | Control::Interrupt | Control::Press) {
            self.interrupted = self.responding || self.pending;
            if openai && self.responding {
                frames.push(json!({"type":"response.cancel"}));
            }
            self.pending = false;
        }
        match command {
            Control::Press if self.ptt && !self.muted && !self.pressed => {
                self.pressed = true;
                self.sent = 0;
                frames.push(if openai {
                    json!({"type":"input_audio_buffer.clear"})
                } else {
                    json!({"realtimeInput":{"activityStart":{}}})
                });
            }
            Control::Release if self.pressed => {
                self.pressed = false;
                self.interrupted = false;
                if openai {
                    // OpenAI requires >=100 ms PCM16 for a committed buffer.
                    if self.sent >= 4_800 {
                        frames.push(json!({"type":"input_audio_buffer.commit"}));
                        frames.push(json!({"type":"response.create"}));
                        self.pending = true;
                    } else {
                        frames.push(json!({"type":"input_audio_buffer.clear"}));
                    }
                } else {
                    frames.push(json!({"realtimeInput":{"activityEnd":{}}}));
                    self.pending = self.sent > 0;
                }
            }
            Control::Mute => {
                if openai {
                    frames.push(json!({"type":"input_audio_buffer.clear"}));
                } else if self.pressed {
                    frames.push(json!({"realtimeInput":{"activityEnd":{}}}));
                    self.interrupted = true;
                }
                self.pressed = false;
                self.muted = true;
            }
            Control::Unmute => self.muted = false,
            _ => {}
        }
        frames
    }

    fn play(&self, data: &Value, audio: &Duplex) -> Result<()> {
        if self.muted || self.interrupted || self.pressed {
            return Ok(());
        }
        if let Some(encoded) = data.as_str() {
            let bytes = STANDARD
                .decode(encoded)
                .map_err(|_| anyhow!("Invalid live audio"))?;
            audio.play(&bytes)?;
        }
        Ok(())
    }

    fn handle(&mut self, event: &Value, audio: &Duplex, output: &Output) -> Result<()> {
        match event["type"].as_str() {
            Some("input_audio_buffer.speech_started") => {
                audio.interrupt();
                self.interrupted = false;
                self.pending = false;
            }
            Some("input_audio_buffer.speech_stopped") => self.pending = true,
            Some("response.created") => {
                self.responding = true;
                self.pending = true;
                self.reply.clear();
            }
            Some("conversation.item.input_audio_transcription.completed") => {
                self.transcript.clear();
                append(
                    &mut self.transcript,
                    &event["transcript"],
                    &mut output.lock().unwrap().transcript,
                )?;
            }
            Some("response.output_audio.delta" | "response.audio.delta") => {
                self.play(&event["delta"], audio)?
            }
            Some("response.output_audio_transcript.delta" | "response.audio_transcript.delta") => {
                if !self.muted && !self.interrupted {
                    append(
                        &mut self.reply,
                        &event["delta"],
                        &mut output.lock().unwrap().reply,
                    )?;
                }
            }
            Some("response.output_audio_transcript.done" | "response.audio_transcript.done") => {
                if !self.muted && !self.interrupted {
                    self.reply.clear();
                    append(
                        &mut self.reply,
                        &event["transcript"],
                        &mut output.lock().unwrap().reply,
                    )?;
                }
            }
            Some("response.done" | "response.cancelled") => {
                if event["response"]["status"] == "failed" {
                    bail!("Live voice response failed");
                }
                self.responding = false;
                self.pending = false;
                self.interrupted = false;
            }
            _ if event["serverContent"].is_object() => {
                let part = &event["serverContent"];
                if part["interrupted"] == true {
                    audio.interrupt();
                    self.responding = false;
                    self.interrupted = false;
                    self.reply.clear();
                }
                append(
                    &mut self.transcript,
                    &part["inputTranscription"]["text"],
                    &mut output.lock().unwrap().transcript,
                )?;
                if !self.interrupted && !self.muted {
                    append(
                        &mut self.reply,
                        &part["outputTranscription"]["text"],
                        &mut output.lock().unwrap().reply,
                    )?;
                }
                if let Some(parts) = part["modelTurn"]["parts"].as_array() {
                    self.responding = true;
                    self.pending = false;
                    self.transcript.clear();
                    for item in parts {
                        self.play(&item["inlineData"]["data"], audio)?;
                    }
                }
                if part["turnComplete"] == true {
                    self.responding = false;
                    self.pending = false;
                    self.interrupted = false;
                    self.transcript.clear();
                    self.reply.clear();
                }
            }
            _ => {}
        }
        Ok(())
    }
}

fn append(buffer: &mut String, delta: &Value, out: &mut Option<String>) -> Result<()> {
    if let Some(text) = delta.as_str().filter(|value| !value.is_empty()) {
        if buffer.len() + text.len() > 64 * 1024 {
            bail!("Live voice caption too long");
        }
        buffer.push_str(text);
        *out = Some(buffer.clone());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn push_to_talk_requires_a_real_buffer_and_mute_discards_pending_audio() {
        let mut turn = Turn {
            ptt: true,
            ..Default::default()
        };
        assert_eq!(turn.phase(false), "idle");
        assert_eq!(
            turn.control(Engine::OpenAi, Control::Press)[0]["type"],
            "input_audio_buffer.clear"
        );
        assert_eq!(turn.phase(false), "listening");
        assert_eq!(turn.control(Engine::OpenAi, Control::Release).len(), 1);
        turn.control(Engine::OpenAi, Control::Press);
        turn.sent = 5800;
        let commit = turn.control(Engine::OpenAi, Control::Release);
        assert_eq!(commit[0]["type"], "input_audio_buffer.commit");
        assert_eq!(commit[1]["type"], "response.create");
        assert_eq!(turn.phase(false), "thinking");
        turn.control(Engine::OpenAi, Control::Press);
        turn.control(Engine::OpenAi, Control::Mute);
        assert!(turn.control(Engine::OpenAi, Control::Release).is_empty());
        assert_eq!(turn.phase(false), "muted");
    }
}

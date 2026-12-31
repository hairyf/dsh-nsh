use super::*;
use cpal::{
    FromSample, SampleFormat, SizedSample,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};
use std::time::Instant;

struct Capture {
    key: Key,
    samples: Vec<i16>,
    limit: usize,
    peak: f32,
    heartbeat: Instant,
    connection: DshConnection,
    provider: String,
    location: String,
    language: String,
}
static MIC: Mutex<Option<Capture>> = Mutex::new(None);

// Reserve before waiting for the permission dialog or a host connection.
// A cancel during either wait must prevent a late microphone start.
static OPENING: Mutex<Option<Key>> = Mutex::new(None);
pub(super) struct Opening(Key);
impl Opening {
    pub(super) fn reserve(key: Key) -> Result<Self> {
        let mut pending = OPENING.lock().unwrap();
        if pending.is_some() || MIC.lock().unwrap().is_some() {
            bail!("Microphone busy");
        }
        *pending = Some(key);
        Ok(Self(key))
    }
    pub(super) fn active(&self) -> bool {
        *OPENING.lock().unwrap() == Some(self.0)
    }
}
impl Drop for Opening {
    fn drop(&mut self) {
        OPENING.lock().unwrap().take_if(|key| *key == self.0);
    }
}

#[cfg(target_os = "android")]
mod android {
    use super::*;
    use nsh::permissions::{self, Permission};
    use std::sync::atomic::{AtomicBool, Ordering};
    const RECORD: &str = "android.permission.RECORD_AUDIO";
    static VERIFIED: AtomicBool = AtomicBool::new(false);
    pub(super) fn invalidate() {
        VERIFIED.store(false, Ordering::Release);
    }
    fn granted() -> bool {
        matches!(permissions::state(RECORD), Ok(Permission::Granted))
    }
    pub(super) fn available() -> bool {
        if !granted() {
            invalidate();
            return false;
        }
        VERIFIED.load(Ordering::Acquire)
    }
    pub(in super::super) async fn request_input(key: Key) -> Result<bool> {
        let opening = Opening::reserve(key)?;
        invalidate();
        if !matches!(
            permissions::request(&[RECORD]).await.as_deref(),
            Ok([Permission::Granted])
        ) || !opening.active()
            || !granted()
        {
            return Ok(false);
        }
        // No samples leave the callback. Android may deliver only zeroes when
        // the sensor privacy switch is on or a competing recorder has priority.
        tokio::task::spawn_blocking(move || probe(opening)).await?
    }
    fn probe(opening: Opening) -> Result<bool> {
        if !opening.active() || !granted() {
            return Ok(false);
        }
        let (dev, config) = device()?;
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let err = tx.clone();
        let audio = dev.build_input_stream(
            &config.config(),
            move |data: &[i16], _| {
                if data.iter().any(|&v| v != 0) {
                    let _ = tx.try_send(true);
                }
            },
            move |_| {
                let _ = err.try_send(false);
            },
            None,
        )?;
        if !opening.active() || !granted() {
            return Ok(false);
        }
        audio.play()?;
        let start = Instant::now();
        let mut detected = false;
        while opening.active() && start.elapsed() < Duration::from_secs(1) {
            match rx.recv_timeout(Duration::from_millis(20)) {
                Ok(signal) => {
                    detected = signal;
                    break;
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                _ => {}
            }
        }
        drop(audio);
        // A cancelled probe may finish after a newer owner's successful test.
        // Only the current reservation may publish its result.
        let valid = detected && granted();
        let pending = OPENING.lock().unwrap();
        if *pending != Some(opening.0) {
            return Ok(false);
        }
        VERIFIED.store(valid, Ordering::Release);
        Ok(valid)
    }
}
#[cfg(target_os = "android")]
pub(super) use android::request_input;

pub(super) fn device() -> Result<(cpal::Device, cpal::SupportedStreamConfig)> {
    let dev = cpal::default_host()
        .default_input_device()
        .ok_or_else(|| anyhow!("No microphone"))?;
    // CPAL's Android config enumeration needs ndk_context, which NSH does
    // not initialize. Open AAudio directly with the same format as the probe.
    #[cfg(target_os = "android")]
    let config = cpal::SupportedStreamConfig::new(
        1,
        48000,
        cpal::SupportedBufferSize::Unknown,
        SampleFormat::I16,
    );
    #[cfg(not(target_os = "android"))]
    let config = dev.default_input_config()?;
    if !matches!(
        config.sample_format(),
        SampleFormat::F32 | SampleFormat::I16 | SampleFormat::U16
    ) || config.channels() == 0
        || config.sample_rate() < 16000
    {
        bail!("Unsupported microphone format");
    }
    Ok((dev, config))
}
pub(super) fn available() -> bool {
    #[cfg(target_os = "ios")]
    return permission_granted();
    #[cfg(target_os = "android")]
    if !permission_granted() {
        return false;
    }
    #[cfg(not(target_os = "ios"))]
    device().is_ok()
}

#[cfg(target_os = "android")]
pub(super) fn permission_granted() -> bool {
    android::available()
}

#[cfg(target_os = "ios")]
pub(super) fn permission_granted() -> bool {
    super::ios::available()
}

pub(super) struct MonoInput {
    rate: u32,
    source: u32,
    channels: usize,
    sum: f32,
    count: u32,
    clock: u32,
}

impl MonoInput {
    pub(super) fn new(config: &cpal::StreamConfig, rate: u32) -> Self {
        Self {
            rate,
            source: config.sample_rate,
            channels: config.channels as usize,
            sum: 0.,
            count: 0,
            clock: 0,
        }
    }

    pub(super) fn push<T: SizedSample>(
        &mut self,
        data: &[T],
        samples: &mut Vec<i16>,
        limit: usize,
        peak: &mut f32,
    ) where
        f32: FromSample<T>,
    {
        for frame in data.chunks_exact(self.channels) {
            if samples.len() >= limit {
                break;
            }
            let sample =
                frame.iter().map(|v| f32::from_sample_(*v)).sum::<f32>() / self.channels as f32;
            *peak = peak.max(sample.abs().min(1.));
            self.sum += sample;
            self.count += 1;
            self.clock += self.rate;
            if self.clock >= self.source {
                let pcm = ((self.sum / self.count as f32).clamp(-1., 1.) * 32767.) as i16;
                while self.clock >= self.source && samples.len() < limit {
                    samples.push(pcm);
                    self.clock -= self.source;
                }
                self.sum = 0.;
                self.count = 0;
            }
        }
    }
}

fn stream<T: SizedSample>(
    key: Key,
    dev: &cpal::Device,
    config: &cpal::StreamConfig,
) -> Result<cpal::Stream>
where
    f32: FromSample<T>,
{
    let mut input = MonoInput::new(config, 16000);
    Ok(dev.build_input_stream(
        config,
        move |data: &[T], _| {
            let mut slot = MIC.lock().unwrap();
            let Some(mic) = slot.as_mut().filter(|m| m.key == key) else {
                return;
            };
            input.push(data, &mut mic.samples, mic.limit, &mut mic.peak);
        },
        move |_| {
            #[cfg(target_os = "android")]
            android::invalidate();
            cancel(key);
        },
        None,
    )?)
}

fn sample_limit(params: &Value) -> Result<usize> {
    let bytes = params["maxAudioBytes"].as_u64().unwrap_or_default();
    let seconds = params["maxDurationSeconds"].as_f64().unwrap_or_default();
    if bytes < 46 || seconds < 1.0 {
        bail!("Invalid recording limits");
    }
    // The Host accepts fractional seconds. Truncate to complete PCM16 samples.
    Ok(((bytes - 44) / 2).min((seconds.min(120.0) * 16000.0) as u64) as usize)
}

pub(super) fn start(opening: &Opening, params: Value, connection: DshConnection) -> Result<()> {
    let key = opening.0;
    if !opening.active() {
        bail!("Recording cancelled");
    }
    #[cfg(target_os = "android")]
    if !android::available() {
        bail!("Microphone not verified");
    }
    #[cfg(target_os = "ios")]
    let session = super::ios::Session::open()?;
    let (dev, config) = device()?;
    let limit = sample_limit(&params)?;
    let location = require_str(&params, "location")?;
    if !matches!(location.as_str(), "host-local" | "cloud") {
        bail!("Invalid recognition location");
    }
    let capture = Capture {
        key,
        samples: Vec::with_capacity(limit),
        limit,
        peak: 0.,
        heartbeat: Instant::now(),
        connection,
        provider: require_str(&params, "providerId")?,
        location,
        language: require_str(&params, "language")?,
    };
    let result = match config.sample_format() {
        SampleFormat::F32 => stream::<f32>(key, &dev, &config.config()),
        SampleFormat::I16 => stream::<i16>(key, &dev, &config.config()),
        _ => stream::<u16>(key, &dev, &config.config()),
    };
    #[cfg(target_os = "android")]
    if result.is_err() {
        android::invalidate();
    }
    let audio = result?;
    {
        let pending = OPENING.lock().unwrap();
        if *pending != Some(key) {
            bail!("Recording cancelled");
        }
        let mut slot = MIC.lock().unwrap();
        if slot.is_some() {
            bail!("Microphone busy");
        }
        *slot = Some(capture);
    }
    if let Err(err) = audio.play() {
        #[cfg(target_os = "android")]
        android::invalidate();
        cancel(key);
        return Err(err.into());
    }
    // Release the device even if a destroyed client never gets to send cancel.
    std::thread::spawn(move || {
        #[cfg(target_os = "ios")]
        let _session = session;
        let mut stream = Some(audio);
        let mut progress = (0, Instant::now());
        loop {
            std::thread::sleep(Duration::from_millis(50));
            let mut slot = MIC.lock().unwrap();
            let Some(mic) = slot.as_ref().filter(|m| m.key == key) else {
                break;
            };
            if mic.samples.len() == mic.limit && stream.is_some() {
                // Stop hardware at the limit, retaining the WAV until finish.
                // Stream teardown may join a callback that needs MIC.
                drop(slot);
                drop(stream.take());
                continue;
            }
            if mic.samples.len() != progress.0 {
                progress = (mic.samples.len(), Instant::now());
            }
            if progress.1.elapsed() > Duration::from_secs(3) {
                #[cfg(target_os = "android")]
                android::invalidate();
                *slot = None;
                break;
            }
            if mic.heartbeat.elapsed() > Duration::from_secs(3) {
                *slot = None;
                break;
            }
        }
    });
    Ok(())
}
pub(super) fn level(key: Key) -> Result<Value> {
    #[cfg(target_os = "android")]
    if !android::available() {
        cancel(key);
        bail!("Microphone permission lost");
    }
    let mut slot = MIC.lock().unwrap();
    let mic = slot
        .as_mut()
        .filter(|m| m.key == key)
        .ok_or_else(|| anyhow!("Microphone disconnected"))?;
    mic.heartbeat = Instant::now();
    let peak = std::mem::take(&mut mic.peak);
    Ok(json!({"peak":peak,"full":mic.samples.len()>=mic.limit}))
}
fn take(key: Key) -> Option<Capture> {
    MIC.lock().unwrap().take_if(|m| m.key == key)
}
// After stop the microphone is free, but cancellation must still interrupt
// the catalog check and the in-flight Host RPC, including on device changes.
static TRANSCRIBING: Mutex<BTreeMap<Key, Option<oneshot::Sender<()>>>> =
    Mutex::new(BTreeMap::new());
struct Transcribing(Key);
impl Drop for Transcribing {
    fn drop(&mut self) {
        TRANSCRIBING.lock().unwrap().remove(&self.0);
    }
}
pub(super) fn cancel(key: Key) {
    OPENING.lock().unwrap().take_if(|id| *id == key);
    take(key);
    if let Some(sender) = TRANSCRIBING
        .lock()
        .unwrap()
        .get_mut(&key)
        .and_then(Option::take)
    {
        let _ = sender.send(());
    }
}
fn wav(samples: Vec<i16>) -> Vec<u8> {
    let len = samples.len() as u32 * 2;
    let mut bytes =
        b"RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x80\x3e\0\0\0\x7d\0\0\x02\0\x10\0data"
            .to_vec();
    bytes[4..8].copy_from_slice(&(36 + len).to_le_bytes());
    bytes.extend(len.to_le_bytes());
    bytes.extend(samples.into_iter().flat_map(i16::to_le_bytes));
    bytes
}
pub(super) async fn finish(key: Key) -> Result<Value> {
    let (tx, cancel) = oneshot::channel();
    let mic = {
        // No gap between releasing MIC and publishing the cancellation handle.
        let mut pending = TRANSCRIBING.lock().unwrap();
        if pending.contains_key(&key) {
            bail!("Duplicate transcription");
        }
        let mic = take(key).ok_or_else(|| anyhow!("Recording expired"))?;
        pending.insert(key, Some(tx));
        mic
    };
    let _guard = Transcribing(key);
    tokio::select! {
        biased;
        _ = cancel => bail!("Transcription cancelled"),
        result = timeout(Duration::from_secs(120), transcribe(mic)) => result?,
    }
}

fn accepts(catalog: &Value, id: &str, location: &str, language: &str) -> bool {
    let mut matching = catalog["providers"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|v| v["id"] == id);
    let Some(provider) = matching.next() else {
        return false;
    };
    matching.next().is_none()
        && catalog["selection"]["providerId"] == id
        && provider["location"] == location
        && matches!(
            provider["preparation"]["phase"].as_str(),
            Some("ready" | "standby" | "waking")
        )
        && provider["languages"]
            .as_array()
            .is_some_and(|langs| langs.iter().any(|v| v == language))
}

async fn transcribe(mic: Capture) -> Result<Value> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    #[cfg(target_os = "android")]
    if !android::available() || mic.samples.iter().all(|&sample| sample == 0) {
        android::invalidate();
        bail!("Microphone unavailable or silent");
    }
    if mic.samples.is_empty() {
        bail!("No speech recorded");
    }
    // Never substitute a new automatic winner or send a local recording to
    // a cloud route that re-registered the same id during recording.
    let catalog = mic.connection.rpc_call("speech/catalog", json!({})).await?;
    if !accepts(&catalog, &mic.provider, &mic.location, &mic.language)
        || mic.samples.len() > sample_limit(&catalog)?
    {
        bail!("Speech provider changed or unavailable");
    }
    let request = json!({"providerId":mic.provider,"language":mic.language,"audioBase64":STANDARD.encode(wav(mic.samples))});
    mic.connection
        .rpc_call("speech/transcribe", json!({"request":request}))
        .await
}
#[test]
fn duration_and_wav_byte_limits_bound_whole_samples() {
    let limit = |bytes: u64, seconds: f64| {
        sample_limit(&json!({"maxAudioBytes":bytes,"maxDurationSeconds":seconds}))
    };
    assert_eq!(limit(100000, 1.5).unwrap(), 24000);
    assert_eq!(limit(47, 1.5).unwrap(), 1);
    assert_eq!(limit(10000000, 180.).unwrap(), 120 * 16000);
    assert!(limit(100000, 0.5).is_err());
    assert!(limit(45, 1.0).is_err());
}

#[test]
fn provider_must_still_be_registered_recordable_and_in_the_same_location() {
    let mut host = json!({"selection":{"providerId":"studio"},"providers":[{
        "id":"studio", "location":"host-local", "languages":["auto","zh"],"preparation":{"phase":"standby"}
    }]});
    let allowed = |catalog: &Value| accepts(catalog, "studio", "host-local", "zh");
    assert!(allowed(&host));
    assert!(!accepts(&host, "studio", "host-local", "en"));
    host["providers"][0]["location"] = json!("cloud");
    assert!(!allowed(&host));
    host["providers"][0]["location"] = json!("host-local");
    host["providers"][0]["preparation"]["phase"] = json!("failed");
    assert!(!allowed(&host));
    host["providers"][0]["preparation"]["phase"] = json!("ready");
    host["selection"]["providerId"] = json!("cloud");
    assert!(!allowed(&host));
}

#[tokio::test]
async fn cancel_interrupts_only_the_matching_transcription_and_cleans_up() {
    let key = (41, Uuid::new_v4());
    let (sender, mut rx) = oneshot::channel();
    TRANSCRIBING.lock().unwrap().insert(key, Some(sender));
    let guard = Transcribing(key);
    cancel((42, key.1));
    assert!(matches!(
        rx.try_recv(),
        Err(oneshot::error::TryRecvError::Empty)
    ));
    cancel(key);
    cancel(key);
    rx.try_recv().unwrap();
    drop(guard);
    assert!(!TRANSCRIBING.lock().unwrap().contains_key(&key));
}

#[cfg(not(target_os = "android"))]
#[tokio::test]
async fn recorded_audio_only_reaches_the_registered_route() {
    use axum::{
        Json, Router,
        routing::{get, post},
    };
    use base64::{Engine, engine::general_purpose::STANDARD};
    let (tx, mut requests) = tokio::sync::mpsc::unbounded_channel();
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
            "/api/speech/catalog",
            post(|Json(req): Json<Value>| async move {
                let value = json!({
                    "maxAudioBytes":48, "maxDurationSeconds":1.5,
                    "selection":{"mode":"auto", "providerId":"studio", "language":"zh"},
                    "providers":[{"id":"studio", "name":"Studio", "location":"cloud",
                      "languages":["auto", "zh"], "preparation":{"phase":"ready"}}]
                });
                Json(json!({"rpcId":req["rpcId"],"result":{"ok":true, "value":value}}))
            }),
        )
        .route(
            "/api/speech/transcribe",
            post(move |Json(req): Json<Value>| async move {
                tx.send(req["payload"]["args"].clone()).unwrap();
                Json(json!({"rpcId":req["rpcId"],"result":{"ok":true,"value":{"text":"spoken"}}}))
            }),
        );
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = socket.local_addr().unwrap();
    let host = tokio::spawn(async move { axum::serve(socket, app).await.unwrap() });
    let connection = DshConnection::connect(&format!("http://{address}"), "test", true)
        .await
        .unwrap();
    let recording = |location: &str, samples: Vec<i16>| Capture {
        key: (1, Uuid::new_v4()),
        samples,
        limit: 24000,
        peak: 0.,
        heartbeat: Instant::now(),
        connection: connection.clone(),
        provider: "studio".into(),
        location: location.into(),
        language: "zh".into(),
    };
    assert!(
        transcribe(recording("host-local", vec![1, 2]))
            .await
            .is_err()
    );
    assert!(transcribe(recording("cloud", vec![1, 2, 3])).await.is_err());
    assert!(requests.try_recv().is_err());
    assert_eq!(
        transcribe(recording("cloud", vec![1, 2])).await.unwrap()["text"],
        "spoken"
    );
    assert_eq!(
        requests.try_recv().unwrap(),
        json!({"request":{
            "providerId":"studio", "language":"zh", "audioBase64":STANDARD.encode(wav(vec![1,2]))
        }})
    );
    host.abort();
}

#[test]
fn encodes_mono_pcm16() {
    let bytes = wav(vec![-1, 256]);
    assert_eq!(&bytes[..4], b"RIFF");
    assert_eq!(&bytes[4..8], &40u32.to_le_bytes());
    assert_eq!(&bytes[8..12], b"WAVE");
    assert_eq!(&bytes[24..28], &16000u32.to_le_bytes());
    assert_eq!(&bytes[36..], b"data\x04\0\0\0\xff\xff\0\x01");
}

#[test]
fn cancellation_during_open_prevents_late_start() {
    let key = (1, Uuid::new_v4());
    let first = Opening::reserve(key).unwrap();
    cancel((2, key.1));
    assert!(first.active());
    assert!(Opening::reserve(key).is_err());
    cancel(key);
    assert!(!first.active());
    let next = Opening::reserve((1, Uuid::new_v4())).unwrap();
    drop(first);
    assert!(next.active());
}

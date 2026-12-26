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
    fn active(&self) -> bool {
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

fn device() -> Result<(cpal::Device, cpal::SupportedStreamConfig)> {
    let dev = cpal::default_host()
        .default_input_device()
        .ok_or_else(|| anyhow!("No microphone"))?;
    // CPAL's Android config enumeration needs ndk_context, which NSH does
    // not initialize. Open AAudio directly with the same format as the probe.
    #[cfg(target_os = "android")]
    let config = cpal::SupportedStreamConfig::new(
        1,
        cpal::SampleRate(48000),
        cpal::SupportedBufferSize::Unknown,
        SampleFormat::I16,
    );
    #[cfg(not(target_os = "android"))]
    let config = dev.default_input_config()?;
    if !matches!(
        config.sample_format(),
        SampleFormat::F32 | SampleFormat::I16 | SampleFormat::U16
    ) || config.channels() == 0
        || config.sample_rate().0 < 16000
    {
        bail!("Unsupported microphone format");
    }
    Ok((dev, config))
}
pub(super) fn available() -> bool {
    #[cfg(target_os = "android")]
    if !android::available() {
        return false;
    }
    device().is_ok()
}

fn stream<T: SizedSample>(
    key: Key,
    dev: &cpal::Device,
    config: &cpal::StreamConfig,
) -> Result<cpal::Stream>
where
    f32: FromSample<T>,
{
    let (channels, rate) = (config.channels as usize, config.sample_rate.0);
    let (mut sum, mut count, mut clock) = (0.0, 0, 0);
    Ok(dev.build_input_stream(
        config,
        move |data: &[T], _| {
            let mut slot = MIC.lock().unwrap();
            let Some(mic) = slot.as_mut().filter(|m| m.key == key) else {
                return;
            };
            for frame in data.chunks_exact(channels) {
                if mic.samples.len() >= mic.limit {
                    break;
                }
                let sample =
                    frame.iter().map(|v| f32::from_sample_(*v)).sum::<f32>() / channels as f32;
                mic.peak = mic.peak.max(sample.abs());
                sum += sample;
                count += 1;
                clock += 16000;
                if clock >= rate {
                    mic.samples
                        .push(((sum / count as f32).clamp(-1., 1.) * 32767.) as i16);
                    clock -= rate;
                    sum = 0.;
                    count = 0;
                }
            }
        },
        move |_| {
            #[cfg(target_os = "android")]
            android::invalidate();
            cancel(key);
        },
        None,
    )?)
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
    let (dev, config) = device()?;
    let limit = params["maxAudioBytes"]
        .as_u64()
        .unwrap_or(0)
        .saturating_sub(44)
        / 2;
    let limit =
        limit.min(params["maxDurationSeconds"].as_u64().unwrap_or(0).min(120) * 16000) as usize;
    if limit == 0 {
        bail!("Invalid recording limits");
    }
    let capture = Capture {
        key,
        samples: Vec::with_capacity(limit),
        limit,
        peak: 0.,
        heartbeat: Instant::now(),
        connection,
        provider: require_str(&params, "providerId")?,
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
pub(super) fn cancel(key: Key) {
    OPENING.lock().unwrap().take_if(|id| *id == key);
    take(key);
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
    use base64::{Engine, engine::general_purpose::STANDARD};
    let mic = take(key).ok_or_else(|| anyhow!("Recording expired"))?;
    #[cfg(target_os = "android")]
    if !android::available() || mic.samples.iter().all(|&sample| sample == 0) {
        android::invalidate();
        bail!("Microphone unavailable or silent");
    }
    if mic.samples.is_empty() {
        bail!("No speech recorded");
    }
    let request = json!({"providerId":mic.provider,"language":mic.language,"audioBase64":STANDARD.encode(wav(mic.samples))});
    timeout(
        Duration::from_secs(120),
        mic.connection
            .rpc_call("speech/transcribe", json!({"request":request})),
    )
    .await?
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

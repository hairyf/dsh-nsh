use super::*;
use capture::{MonoInput, Opening};
use cpal::{
    FromSample, SampleFormat, SizedSample,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};
use std::{collections::VecDeque, time::Instant};

const PLAYBACK_RATE: u32 = 24_000;
const MAX_OUTPUT: usize = PLAYBACK_RATE as usize * 30;
const MAX_INPUT: usize = 24_000;

pub(in super::super) struct Duplex {
    buffers: Shared,
    _input: cpal::Stream,
    _output: cpal::Stream,
    #[cfg(target_os = "ios")]
    _session: super::ios::Session,
    _reservation: Opening,
}

type Shared = Arc<Mutex<Buffers>>;
struct Buffers {
    recording: bool,
    failed: bool,
    peak: f32,
    last_input: Instant,
    input: Vec<i16>,
    output: VecDeque<i16>,
}

impl Default for Buffers {
    fn default() -> Self {
        Self {
            recording: false,
            failed: false,
            peak: 0.,
            last_input: Instant::now(),
            input: Vec::with_capacity(MAX_INPUT),
            output: VecDeque::with_capacity(PLAYBACK_RATE as usize),
        }
    }
}

fn input<T: SizedSample>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    rate: u32,
    buffers: &Shared,
) -> Result<cpal::Stream>
where
    f32: FromSample<T>,
{
    let (audio, error) = (buffers.clone(), buffers.clone());
    let mut sampler = MonoInput::new(config, rate);
    let config_copy = config.clone();
    Ok(device.build_input_stream(
        config,
        move |data: &[T], _| {
            let Ok(mut guard) = audio.try_lock() else {
                return;
            };
            let state = &mut *guard;
            state.last_input = Instant::now();
            if state.recording {
                sampler.push(data, &mut state.input, MAX_INPUT, &mut state.peak);
            } else {
                sampler = MonoInput::new(&config_copy, rate);
            }
        },
        move |_| error.lock().unwrap().failed = true,
        None,
    )?)
}

fn output<T: SizedSample + FromSample<i16>>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    buffers: &Shared,
) -> Result<cpal::Stream> {
    let (audio, error) = (buffers.clone(), buffers.clone());
    let channels = config.channels as usize;
    let rate = config.sample_rate;
    let mut clock = 0;
    Ok(device.build_output_stream(
        config,
        move |data: &mut [T], _| {
            let Ok(mut state) = audio.try_lock() else {
                data.fill(T::EQUILIBRIUM);
                return;
            };
            for frame in data.chunks_exact_mut(channels) {
                frame.fill(T::from_sample_(state.output.front().copied().unwrap_or(0)));
                clock += PLAYBACK_RATE;
                while clock >= rate {
                    clock -= rate;
                    state.output.pop_front();
                }
            }
        },
        move |_| error.lock().unwrap().failed = true,
        None,
    )?)
}

impl Duplex {
    pub(in super::super) async fn open(owner: usize, rate: u32) -> Result<Self> {
        let reservation = Opening::reserve((owner, Uuid::new_v4()))?;
        let (tx, rx) = oneshot::channel();
        tokio::task::spawn_blocking(move || {
            if !tx.is_closed() {
                let opened = Self::start(reservation, rate, &tx);
                let _ = tx.send(opened);
            }
        });
        rx.await?
    }

    fn start(reservation: Opening, rate: u32, tx: &oneshot::Sender<Result<Self>>) -> Result<Self> {
        #[cfg(any(target_os = "android", target_os = "ios"))]
        if !capture::permission_granted() {
            bail!("Microphone permission required");
        }
        #[cfg(target_os = "ios")]
        let session = super::ios::Session::open()?;
        let buffers = Shared::default();
        let (mic, config) = capture::device()?;
        let input = match config.sample_format() {
            SampleFormat::F32 => input::<f32>(&mic, &config.config(), rate, &buffers),
            SampleFormat::I16 => input::<i16>(&mic, &config.config(), rate, &buffers),
            _ => input::<u16>(&mic, &config.config(), rate, &buffers),
        }?;
        let speaker = cpal::default_host()
            .default_output_device()
            .ok_or_else(|| anyhow!("Audio output unavailable"))?;
        #[cfg(target_os = "android")]
        let config = cpal::SupportedStreamConfig::new(
            1,
            48_000,
            cpal::SupportedBufferSize::Unknown,
            SampleFormat::I16,
        );
        #[cfg(not(target_os = "android"))]
        let config = speaker.default_output_config()?;
        if config.channels() == 0 || config.sample_rate() == 0 {
            bail!("Invalid playback format");
        }
        let output = match config.sample_format() {
            SampleFormat::F32 => output::<f32>(&speaker, &config.config(), &buffers),
            SampleFormat::I16 => output::<i16>(&speaker, &config.config(), &buffers),
            SampleFormat::U16 => output::<u16>(&speaker, &config.config(), &buffers),
            _ => bail!("Unsupported playback format"),
        }?;
        if tx.is_closed() {
            bail!("Live voice cancelled");
        }
        input.play()?;
        output.play()?;
        Ok(Self {
            buffers,
            _input: input,
            _output: output,
            #[cfg(target_os = "ios")]
            _session: session,
            _reservation: reservation,
        })
    }

    pub(in super::super) fn record(&self, enabled: bool) {
        let mut state = self.buffers.lock().unwrap();
        state.recording = enabled;
        if !enabled {
            state.input.clear();
            state.peak = 0.;
        }
    }

    pub(in super::super) fn read(&self) -> Result<(Vec<u8>, f32, bool)> {
        #[cfg(any(target_os = "android", target_os = "ios"))]
        if !capture::permission_granted() {
            bail!("Microphone permission lost");
        }
        let mut state = self.buffers.lock().unwrap();
        if state.failed || state.last_input.elapsed() > Duration::from_secs(3) {
            bail!("Audio device disconnected");
        }
        if state.input.len() == MAX_INPUT {
            bail!("Voice input queue full");
        }
        let samples = state.input.drain(..).flat_map(i16::to_le_bytes).collect();
        Ok((
            samples,
            std::mem::take(&mut state.peak),
            !state.output.is_empty(),
        ))
    }

    pub(in super::super) fn play(&self, pcm: &[u8]) -> Result<()> {
        let mut state = self.buffers.lock().unwrap();
        if !pcm.len().is_multiple_of(2) || state.output.len() + pcm.len() / 2 > MAX_OUTPUT {
            bail!("Invalid or excessive voice output");
        }
        state.output.extend(
            pcm.chunks_exact(2)
                .map(|pair| i16::from_le_bytes([pair[0], pair[1]])),
        );
        Ok(())
    }

    pub(in super::super) fn interrupt(&self) {
        self.buffers.lock().unwrap().output.clear();
    }
}

#[test]
fn live_input_is_mono_and_resampled_across_callback_boundaries() {
    let config = cpal::StreamConfig {
        channels: 2,
        sample_rate: 44_100,
        buffer_size: cpal::BufferSize::Default,
    };
    for rate in [16_000, 24_000] {
        let mut input = MonoInput::new(&config, rate);
        let mut samples = vec![];
        let mut peak = 0.;
        for chunk in [1f32, 0.].repeat(4410).chunks(254) {
            input.push(chunk, &mut samples, MAX_INPUT, &mut peak);
        }
        assert_eq!(samples.len(), rate as usize / 10);
        assert_eq!(peak, 0.5);
        assert!(samples.iter().all(|&sample| sample == 16383));
    }
}

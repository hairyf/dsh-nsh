//! AVAudioSession is device-wide. Only the active microphone owner changes its route.
#![allow(deprecated)] // iOS 16 still needs AVAudioSession's permission API.
use super::*;
use block2::RcBlock;
use objc2::runtime::Bool;
use objc2_avf_audio::{
    AVAudioSession, AVAudioSessionCategory, AVAudioSessionCategoryOptions as Options,
    AVAudioSessionCategoryPlayAndRecord, AVAudioSessionMode, AVAudioSessionRecordPermission,
    AVAudioSessionSetActiveOptions,
};

pub(super) fn available() -> bool {
    // SAFETY: these properties are read from Apple's shared session, without activating it.
    unsafe {
        let session = AVAudioSession::sharedInstance();
        session.recordPermission() == AVAudioSessionRecordPermission::Granted
            && session.isInputAvailable()
    }
}

pub(super) async fn request() -> bool {
    let (tx, rx) = oneshot::channel();
    {
        let sender = Mutex::new(Some(tx));
        let callback = RcBlock::new(move |granted: Bool| {
            if let Some(tx) = sender.lock().unwrap().take() {
                let _ = tx.send(granted.as_bool());
            }
        });
        // SAFETY: iOS copies the block for asynchronous delivery. The block owns its channel.
        unsafe { AVAudioSession::sharedInstance().requestRecordPermission(&callback) };
    }
    rx.await.unwrap_or(false) && available()
}

pub(super) struct Session {
    category: String,
    mode: String,
    options: Options,
}

// The previous dictation stream may still be tearing down on its capture thread.
static ROUTE_IN_USE: Mutex<bool> = Mutex::new(false);

impl Session {
    pub(super) fn open() -> Result<Self> {
        if !available() {
            bail!("Microphone not authorized");
        }
        {
            let mut active = ROUTE_IN_USE.lock().unwrap();
            if *active {
                bail!("Microphone busy");
            }
            *active = true;
        }
        // SAFETY: the caller holds the shared microphone reservation and restores the
        // previous route only after CPAL's input and output streams have closed.
        unsafe {
            let session = AVAudioSession::sharedInstance();
            let previous = Self {
                category: session.category().to_string(),
                mode: session.mode().to_string(),
                options: session.categoryOptions(),
            };
            let play_record = AVAudioSessionCategoryPlayAndRecord
                .ok_or_else(|| anyhow!("Audio recording unavailable"))?;
            session
                .setCategory_withOptions_error(
                    play_record,
                    Options::DefaultToSpeaker | Options::AllowBluetoothHFP,
                )
                .map_err(|_| anyhow!("Audio input unavailable"))?;
            session
                .setActive_error(true)
                .map_err(|_| anyhow!("Audio session unavailable"))?;
            Ok(previous)
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        // SAFETY: use the retained category and mode values captured when opening.
        unsafe {
            let session = AVAudioSession::sharedInstance();
            let _ = session.setActive_withOptions_error(
                false,
                AVAudioSessionSetActiveOptions::NotifyOthersOnDeactivation,
            );
            let _ = session.setCategory_mode_options_error(
                &AVAudioSessionCategory::from_str(&self.category),
                &AVAudioSessionMode::from_str(&self.mode),
                self.options,
            );
        }
        *ROUTE_IN_USE.lock().unwrap() = false;
    }
}

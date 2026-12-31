//! Local notification extensions for NSH 0.11.1. The UI owns permission,
//! ordinary notifications, navigation and the lifetime of each request.
use nsh_core::prelude::*;
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;

#[cfg(target_os = "android")]
mod android;
#[cfg(any(target_os = "ios", target_os = "macos"))]
mod apple;
#[cfg(windows)]
mod windows;

#[derive(serde::Deserialize)]
#[cfg(windows)]
struct Alert {
    id: String,
    title: String,
    body: String,
    actions: Vec<Action>,
}

#[derive(serde::Deserialize)]
#[cfg(windows)]
struct Action {
    id: String,
    label: String,
    placeholder: Option<String>,
}

// WinRT and UserNotifications call back on arbitrary threads. Never hold a
// QuickJS handle there. Dropping the sender wakes the old VM on remount.
struct Listener {
    token: String,
    #[cfg_attr(not(any(windows, target_vendor = "apple")), allow(dead_code))]
    sender: mpsc::Sender<String>,
    receiver: Arc<tokio::sync::Mutex<mpsc::Receiver<String>>>,
}
static LISTENER: Mutex<Option<Listener>> = Mutex::new(None);

#[cfg(any(windows, target_vendor = "apple"))]
fn pressed(id: &str, input: &str) {
    if let Some(listener) = &*LISTENER.lock().unwrap() {
        let _ = listener
            .sender
            .try_send(serde_json::json!({"id":id, "input":input}).to_string());
    }
}

/// Platform extensions for inline replies, decisions and live progress.
#[module]
pub struct NativeNotifications;

#[module]
impl NativeNotifications {
    /// An opaque single-use action or listener identifier.
    pub fn token() -> String {
        uuid::Uuid::new_v4().to_string()
    }

    /// Start listening for action callbacks in the current window.
    pub fn listen(token: String) {
        let (tx, rx) = mpsc::channel(32);
        *LISTENER.lock().unwrap() = Some(Listener {
            token,
            sender: tx,
            receiver: Arc::new(tokio::sync::Mutex::new(rx)),
        });
        #[cfg(any(target_os = "ios", target_os = "macos"))]
        apple::install();
    }

    /// Detach this listener and wake any pending next call.
    pub fn stop(token: String) {
        let mut current = LISTENER.lock().unwrap();
        if current
            .as_ref()
            .is_some_and(|listener| listener.token == token)
        {
            *current = None;
        }
    }

    /// Wait for a JSON-encoded action, or null when detached.
    pub async fn next(token: String) -> Option<String> {
        let receiver = LISTENER
            .lock()
            .unwrap()
            .as_ref()
            .filter(|listener| listener.token == token)?
            .receiver
            .clone();
        receiver.lock().await.recv().await
    }

    /// False asks the caller to use NSH's plain notification path.
    pub fn show(payload: String) -> bool {
        #[cfg(windows)]
        {
            return serde_json::from_str(&payload).is_ok_and(|alert| windows::show(alert).is_ok());
        }
        #[cfg(target_os = "android")]
        {
            return android::send(&payload);
        }
        #[cfg(any(target_os = "ios", target_os = "macos"))]
        {
            return apple::send(&payload);
        }
        #[cfg(not(any(windows, target_os = "android", target_os = "ios", target_os = "macos")))]
        {
            let _ = payload;
            false
        }
    }
}

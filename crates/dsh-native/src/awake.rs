// A power request follows the client, not the thread dispatching the UI event.
#[cfg(windows)]
pub struct Guard(std::os::windows::io::OwnedHandle);

#[cfg(windows)]
impl Guard {
    pub fn acquire() -> Option<Self> {
        use std::os::windows::io::FromRawHandle;
        use windows_sys::Win32::{
            Foundation::INVALID_HANDLE_VALUE,
            System::{
                Power::{PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest},
                Threading::{POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0},
            },
        };
        let mut reason: Vec<u16> = "DeepSeek Harness is running a task\0".encode_utf16().collect();
        let context = REASON_CONTEXT {
            Version: 0,
            Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
            Reason: REASON_CONTEXT_0 { SimpleReasonString: reason.as_mut_ptr() },
        };
        // The context and UTF-16 string stay alive for PowerCreateRequest.
        let handle = unsafe { PowerCreateRequest(&context) };
        if handle == INVALID_HANDLE_VALUE || handle.is_null() {
            return None;
        }
        let owned = unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(handle) };
        (unsafe { PowerSetRequest(handle, PowerRequestSystemRequired) } != 0).then_some(Self(owned))
    }
}

#[cfg(windows)]
impl Drop for Guard {
    fn drop(&mut self) {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::Power::{PowerClearRequest, PowerRequestSystemRequired};
        unsafe { PowerClearRequest(self.0.as_raw_handle(), PowerRequestSystemRequired) };
    }
}

#[cfg(not(windows))]
pub struct Guard(std::process::Child);

#[cfg(not(windows))]
impl Guard {
    pub fn acquire() -> Option<Self> {
        // Tie caffeinate to this PID and systemd-inhibit to this process's stdin pipe.
        use std::process::{Command, Stdio};
        let mut cmd = if cfg!(target_os = "macos") {
            let mut cmd = Command::new("/usr/bin/caffeinate");
            cmd.args(["-i", "-w", &std::process::id().to_string()]);
            cmd
        } else if cfg!(target_os = "linux") {
            let mut cmd = Command::new("systemd-inhibit");
            cmd.args(["--what=idle:sleep", "--who=DeepSeek Harness", "--why=Running a task", "cat"]);
            cmd
        } else {
            return None;
        };
        cmd.stdin(Stdio::piped()).stdout(Stdio::null()).spawn().ok().map(Self)
    }
}

#[cfg(not(windows))]
impl Drop for Guard {
    fn drop(&mut self) {
        self.0.stdin.take();
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

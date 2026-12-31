use std::ffi::{CStr, CString, c_char};

unsafe extern "C" {
    fn dsh_install(callback: extern "C" fn(*const c_char, *const c_char));
    fn dsh_notify(payload: *const c_char) -> bool;
}

extern "C" fn callback(id: *const c_char, text: *const c_char) {
    // SAFETY: the Swift delegate keeps both strings alive for this call.
    unsafe {
        super::pressed(
            &CStr::from_ptr(id).to_string_lossy(),
            &CStr::from_ptr(text).to_string_lossy(),
        );
    }
}

pub(super) fn install() {
    unsafe { dsh_install(callback) }
}

pub(super) fn send(payload: &str) -> bool {
    CString::new(payload).is_ok_and(|data| unsafe { dsh_notify(data.as_ptr()) })
}

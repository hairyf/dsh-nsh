//! Windows ignores Unix mode bits. Install the private inheritable DACL at
//! creation, and refuse rather than rewriting permissions on existing folders.
use std::io;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::MetadataExt;
use std::os::windows::io::{FromRawHandle, OwnedHandle};
use std::path::Path;
use std::ptr::{addr_of_mut, null_mut};
use windows_sys::Win32::Foundation::{ERROR_ALREADY_EXISTS, LocalFree};
use windows_sys::Win32::Security::Authorization::*;
use windows_sys::Win32::Security::*;
use windows_sys::Win32::Storage::FileSystem::{CreateDirectoryW, FILE_ATTRIBUTE_REPARSE_POINT};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

struct Local(*mut std::ffi::c_void);

impl Drop for Local {
    fn drop(&mut self) {
        // SAFETY: each pointer is an allocation returned by an ACL conversion
        // or GetNamedSecurityInfoW and owned by exactly one Local.
        unsafe {
            LocalFree(self.0);
        }
    }
}

pub(super) fn private_dir(path: &Path) -> io::Result<()> {
    let name: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let denied = || io::Error::from(io::ErrorKind::PermissionDenied);
    // SAFETY: TOKEN_USER is pointer-aligned; the array also holds its variable
    // SID tail. Keep it alive throughout SID conversion and ACL comparison.
    unsafe {
        let mut token = null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return Err(io::Error::last_os_error());
        }
        let _token = OwnedHandle::from_raw_handle(token);
        let mut storage = [0usize; 32];
        let mut size = 0;
        if GetTokenInformation(
            token,
            TokenUser,
            storage.as_mut_ptr().cast(),
            std::mem::size_of_val(&storage) as u32,
            &mut size,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        let sid = (*storage.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        let mut ptr = null_mut();
        if ConvertSidToStringSidW(sid, &mut ptr) == 0 {
            return Err(io::Error::last_os_error());
        }
        let _sid_string = Local(ptr.cast());
        let mut len = 0;
        while *ptr.add(len) != 0 {
            len += 1;
        }
        let user =
            String::from_utf16(std::slice::from_raw_parts(ptr, len)).map_err(|_| denied())?;
        let sddl: Vec<u16> = format!("O:{user}D:P(A;OICI;FA;;;{user})(A;OICI;FA;;;SY)")
            .encode_utf16()
            .chain([0])
            .collect();
        let mut security = null_mut();
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(),
            SDDL_REVISION_1,
            &mut security,
            null_mut(),
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        let _new = Local(security);
        let attrs = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: security,
            bInheritHandle: 0,
        };
        if CreateDirectoryW(name.as_ptr(), &attrs) == 0 {
            let err = io::Error::last_os_error();
            if err.raw_os_error() != Some(ERROR_ALREADY_EXISTS as i32) {
                return Err(err);
            }
        }
        let meta = path.symlink_metadata()?;
        if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(denied());
        }
        let (mut owner, mut acl, mut actual) = (null_mut(), null_mut(), null_mut());
        let code = GetNamedSecurityInfoW(
            name.as_ptr(),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            null_mut(),
            &mut acl,
            null_mut(),
            &mut actual,
        );
        if code != 0 {
            return Err(io::Error::from_raw_os_error(code as i32));
        }
        let _actual = Local(actual);
        let (mut flags, mut revision) = (0, 0);
        if owner.is_null()
            || EqualSid(owner, sid) == 0
            || acl.is_null()
            || (*acl).AceCount == 0
            || GetSecurityDescriptorControl(actual, &mut flags, &mut revision) == 0
            || flags & SE_DACL_PROTECTED == 0
        {
            return Err(denied());
        }
        // Only plain, fully inheritable allow entries for this user or SYSTEM.
        for i in 0..(*acl).AceCount {
            let mut ptr = null_mut();
            if GetAce(acl, i as u32, &mut ptr) == 0 {
                return Err(denied());
            }
            let ace = ptr.cast::<ACCESS_ALLOWED_ACE>();
            if (*ace).Header.AceType != 0
                || (*ace).Header.AceFlags as u32 != (OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE)
            {
                return Err(denied());
            }
            let grantee = addr_of_mut!((*ace).SidStart).cast();
            if EqualSid(grantee, sid) == 0 && IsWellKnownSid(grantee, WinLocalSystemSid) == 0 {
                return Err(denied());
            }
        }
    }
    Ok(())
}

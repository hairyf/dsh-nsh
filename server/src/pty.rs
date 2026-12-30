use anyhow::{Result, anyhow};
use std::ffi::OsString;
use std::path::Path;
use std::sync::{Arc, Mutex};

const MAX_BUFFER_BYTES: usize = 256 * 1024;
const KEEP_BUFFER_BYTES: usize = 192 * 1024;

#[derive(Default)]
pub struct PtyBuffer {
    base_offset: u64,
    data: String,
    pending_utf8: Vec<u8>,
}

impl PtyBuffer {
    pub fn push_bytes(&mut self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        let mut combined;
        let slice: &[u8] = if self.pending_utf8.is_empty() {
            bytes
        } else {
            combined = std::mem::take(&mut self.pending_utf8);
            combined.extend_from_slice(bytes);
            &combined
        };

        let mut cursor = 0;
        while cursor < slice.len() {
            match std::str::from_utf8(&slice[cursor..]) {
                Ok(valid) => {
                    self.data.push_str(valid);
                    break;
                }
                Err(err) => {
                    let valid_len = err.valid_up_to();
                    if valid_len > 0 {
                        let valid =
                            std::str::from_utf8(&slice[cursor..cursor + valid_len]).unwrap();
                        self.data.push_str(valid);
                        cursor += valid_len;
                    }
                    match err.error_len() {
                        Some(invalid_len) => {
                            self.data.push('\u{FFFD}');
                            cursor += invalid_len;
                        }
                        None => {
                            self.pending_utf8.extend_from_slice(&slice[cursor..]);
                            break;
                        }
                    }
                }
            }
        }

        if self.data.len() > MAX_BUFFER_BYTES {
            let mut cut = self.data.len() - KEEP_BUFFER_BYTES;
            while cut < self.data.len() && !self.data.is_char_boundary(cut) {
                cut += 1;
            }
            self.data.drain(..cut);
            self.base_offset += cut as u64;
        }
    }

    pub fn snapshot(&self) -> String {
        self.data.clone()
    }

    pub fn end_offset(&self) -> u64 {
        self.base_offset + self.data.len() as u64
    }

    pub fn read_since(&self, offset: u64) -> (u64, String, bool) {
        let end = self.end_offset();
        if offset < self.base_offset || offset > end {
            return (end, self.data.clone(), true);
        }
        let start = (offset - self.base_offset) as usize;
        if start >= self.data.len() {
            return (end, String::new(), false);
        }
        let mut safe_start = start;
        while safe_start < self.data.len() && !self.data.is_char_boundary(safe_start) {
            safe_start += 1;
        }
        (end, self.data[safe_start..].to_owned(), false)
    }
}

pub enum PtyBackend {
    #[cfg(windows)]
    ConPty(win_conpty::ConPtySession),
    #[cfg(unix)]
    UnixPty(unix_pty::UnixPtySession),
    #[cfg(not(any(windows, unix)))]
    Piped(piped::PipedSession),
}

impl PtyBackend {
    pub fn spawn(
        shell: &str,
        cwd: &Path,
        cols: u16,
        rows: u16,
        buffer: Arc<Mutex<PtyBuffer>>,
    ) -> Result<Self> {
        Self::spawn_with_path(shell, cwd, cols, rows, buffer, None)
    }

    pub(crate) fn spawn_with_path(
        shell: &str,
        cwd: &Path,
        cols: u16,
        rows: u16,
        buffer: Arc<Mutex<PtyBuffer>>,
        path: Option<OsString>,
    ) -> Result<Self> {
        #[cfg(windows)]
        {
            win_conpty::ConPtySession::spawn(shell, cwd, cols, rows, buffer, path).map(Self::ConPty)
        }
        #[cfg(unix)]
        {
            unix_pty::UnixPtySession::spawn(shell, cwd, cols, rows, buffer, path).map(Self::UnixPty)
        }
        #[cfg(not(any(windows, unix)))]
        {
            Ok(Self::Piped(piped::PipedSession::spawn(
                shell, cwd, buffer, path,
            )?))
        }
    }

    pub(crate) fn spawn_command(
        program: &str,
        args: &[String],
        envs: &[(String, String)],
        cwd: &Path,
        cols: u16,
        rows: u16,
        buffer: Arc<Mutex<PtyBuffer>>,
    ) -> Result<Self> {
        #[cfg(windows)]
        {
            win_conpty::ConPtySession::spawn_command(program, args, envs, cwd, cols, rows, buffer)
                .map(Self::ConPty)
        }
        #[cfg(unix)]
        {
            unix_pty::UnixPtySession::spawn_command(program, args, envs, cwd, cols, rows, buffer)
                .map(Self::UnixPty)
        }
        #[cfg(not(any(windows, unix)))]
        {
            Ok(Self::Piped(piped::PipedSession::spawn_command(
                program, args, envs, cwd, buffer,
            )?))
        }
    }

    pub fn write(&mut self, data: &[u8]) -> Result<()> {
        match self {
            #[cfg(windows)]
            Self::ConPty(s) => s.write(data),
            #[cfg(unix)]
            Self::UnixPty(s) => s.write(data),
            #[cfg(not(any(windows, unix)))]
            Self::Piped(s) => s.write(data),
        }
    }

    pub fn resize(&mut self, cols: u16, rows: u16) -> Result<()> {
        match self {
            #[cfg(windows)]
            Self::ConPty(s) => s.resize(cols, rows),
            #[cfg(unix)]
            Self::UnixPty(s) => s.resize(cols, rows),
            #[cfg(not(any(windows, unix)))]
            Self::Piped(_) => Ok(()),
        }
    }

    pub fn is_running(&mut self) -> bool {
        match self {
            #[cfg(windows)]
            Self::ConPty(s) => s.is_running(),
            #[cfg(unix)]
            Self::UnixPty(s) => s.is_running(),
            #[cfg(not(any(windows, unix)))]
            Self::Piped(s) => s.is_running(),
        }
    }

    pub fn kill(&mut self) {
        match self {
            #[cfg(windows)]
            Self::ConPty(s) => s.kill(),
            #[cfg(unix)]
            Self::UnixPty(s) => s.kill(),
            #[cfg(not(any(windows, unix)))]
            Self::Piped(s) => s.kill(),
        }
    }
}

#[cfg(not(any(windows, unix)))]
mod piped {
    use super::*;
    use anyhow::Context;
    use std::io::{Read, Write};
    use std::process::{Child, ChildStdin, Command, Stdio};

    pub struct PipedSession {
        stdin: ChildStdin,
        child: Child,
    }

    impl PipedSession {
        pub fn spawn(
            shell: &str,
            cwd: &Path,
            buffer: Arc<Mutex<PtyBuffer>>,
            path: Option<OsString>,
        ) -> Result<Self> {
            let args: Vec<String> = if cfg!(windows) && (shell == "pwsh" || shell == "powershell") {
                vec!["-NoLogo".into(), "-NoProfile".into()]
            } else {
                Vec::new()
            };
            let envs: Vec<(String, String)> = path
                .map(|p| vec![("PATH".into(), p.to_string_lossy().into_owned())])
                .unwrap_or_default();
            Self::spawn_command(shell, &args, &envs, cwd, buffer)
        }

        pub fn spawn_command(
            program: &str,
            args: &[String],
            envs: &[(String, String)],
            cwd: &Path,
            buffer: Arc<Mutex<PtyBuffer>>,
        ) -> Result<Self> {
            let mut cmd = Command::new(program);
            cmd.args(args);
            for (k, v) in envs {
                cmd.env(k, v);
            }
            cmd.current_dir(cwd)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());

            let mut child = cmd
                .spawn()
                .with_context(|| format!("failed to spawn `{program}`"))?;
            let stdin = child
                .stdin
                .take()
                .ok_or_else(|| anyhow!("missing shell stdin"))?;
            let mut stdout = child
                .stdout
                .take()
                .ok_or_else(|| anyhow!("missing shell stdout"))?;
            let mut stderr = child
                .stderr
                .take()
                .ok_or_else(|| anyhow!("missing shell stderr"))?;

            let out_buf = Arc::clone(&buffer);
            std::thread::spawn(move || {
                let mut chunk = [0u8; 4096];
                while let Ok(n) = stdout.read(&mut chunk) {
                    if n == 0 {
                        break;
                    }
                    out_buf.lock().unwrap().push_bytes(&chunk[..n]);
                }
            });
            let err_buf = Arc::clone(&buffer);
            std::thread::spawn(move || {
                let mut chunk = [0u8; 4096];
                while let Ok(n) = stderr.read(&mut chunk) {
                    if n == 0 {
                        break;
                    }
                    err_buf.lock().unwrap().push_bytes(&chunk[..n]);
                }
            });

            Ok(Self { stdin, child })
        }

        pub fn write(&mut self, data: &[u8]) -> Result<()> {
            self.stdin.write_all(data)?;
            self.stdin.flush()?;
            Ok(())
        }

        pub fn is_running(&mut self) -> bool {
            self.child.try_wait().ok().flatten().is_none()
        }

        pub fn kill(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    impl Drop for PipedSession {
        fn drop(&mut self) {
            self.kill();
        }
    }
}

#[cfg(windows)]
mod win_conpty {
    use super::*;
    use std::ffi::OsStr;
    use std::mem::{size_of, zeroed};
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{
        CloseHandle, HANDLE, INVALID_HANDLE_VALUE, S_OK, STILL_ACTIVE,
    };
    use windows_sys::Win32::Storage::FileSystem::{ReadFile, WriteFile};
    use windows_sys::Win32::System::Console::{
        COORD, ClosePseudoConsole, CreatePseudoConsole, HPCON, ResizePseudoConsole,
    };
    use windows_sys::Win32::System::Pipes::CreatePipe;
    use windows_sys::Win32::System::Threading::{
        CREATE_UNICODE_ENVIRONMENT, CreateProcessW, DeleteProcThreadAttributeList,
        EXTENDED_STARTUPINFO_PRESENT, GetExitCodeProcess, InitializeProcThreadAttributeList,
        LPPROC_THREAD_ATTRIBUTE_LIST, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, PROCESS_INFORMATION,
        STARTF_USESTDHANDLES, STARTUPINFOEXW, TerminateProcess, UpdateProcThreadAttribute,
    };

    struct SendHandle(HANDLE);
    unsafe impl Send for SendHandle {}

    struct SendHpcon(HPCON);
    unsafe impl Send for SendHpcon {}

    fn to_wide_null(s: &OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    // CreateProcessW needs the entire inherited environment when overriding keys.
    fn environment_block(path: Option<&OsStr>, extra: &[(String, String)]) -> Result<Vec<u16>> {
        if let Some(path) = path {
            anyhow::ensure!(!path.encode_wide().any(|c| c == 0), "invalid terminal PATH");
        }
        let mut overrides: Vec<(OsString, OsString)> = extra
            .iter()
            .map(|(k, v)| (OsString::from(k), OsString::from(v)))
            .collect();
        if let Some(path) = path {
            overrides.push((OsString::from("PATH"), path.to_owned()));
        }
        let mut vars: Vec<_> = std::env::vars_os()
            .filter(|(key, _)| {
                !overrides.iter().any(|(ok, _)| {
                    key.as_encoded_bytes()
                        .eq_ignore_ascii_case(ok.as_encoded_bytes())
                })
            })
            .collect();
        vars.extend(overrides);
        vars.sort_by_cached_key(|(key, _)| {
            key.to_string_lossy()
                .to_uppercase()
                .encode_utf16()
                .collect::<Vec<_>>()
        });
        let mut block = Vec::new();
        for (key, value) in vars {
            anyhow::ensure!(
                !key.encode_wide().any(|c| c == 0) && !value.encode_wide().any(|c| c == 0),
                "invalid env var"
            );
            block.extend(key.encode_wide());
            block.push(b'=' as u16);
            block.extend(value.encode_wide());
            block.push(0);
        }
        block.push(0);
        Ok(block)
    }

    fn quote_win_arg(arg: &str) -> String {
        if !arg.is_empty()
            && !arg
                .bytes()
                .any(|b| matches!(b, b' ' | b'\t' | b'\n' | b'\x0b' | b'"'))
        {
            return arg.to_owned();
        }
        let mut out = String::from("\"");
        let mut slashes = 0usize;
        for ch in arg.chars() {
            match ch {
                '\\' => slashes += 1,
                '"' => {
                    for _ in 0..slashes * 2 + 1 {
                        out.push('\\');
                    }
                    out.push('"');
                    slashes = 0;
                }
                _ => {
                    for _ in 0..slashes {
                        out.push('\\');
                    }
                    out.push(ch);
                    slashes = 0;
                }
            }
        }
        for _ in 0..slashes * 2 {
            out.push('\\');
        }
        out.push('"');
        out
    }

    fn build_command_line(shell: &str) -> String {
        let resolved = which::which(shell)
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|_| shell.to_owned());
        let quoted = quote_win_arg(&resolved);
        let lower = shell.to_ascii_lowercase();
        if lower == "pwsh"
            || lower == "pwsh.exe"
            || lower == "powershell"
            || lower == "powershell.exe"
        {
            format!("{quoted} -NoLogo")
        } else {
            quoted
        }
    }

    fn build_argv_line(program: &str, args: &[String]) -> String {
        let resolved = which::which(program)
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|_| program.to_owned());
        let mut line = quote_win_arg(&resolved);
        for arg in args {
            line.push(' ');
            line.push_str(&quote_win_arg(arg));
        }
        line
    }

    pub struct ConPtySession {
        hpc: Option<SendHpcon>,
        input_write: Option<SendHandle>,
        process: Option<SendHandle>,
    }

    impl ConPtySession {
        pub fn spawn(
            shell: &str,
            cwd: &Path,
            cols: u16,
            rows: u16,
            buffer: Arc<Mutex<PtyBuffer>>,
            path: Option<OsString>,
        ) -> Result<Self> {
            let environment = path
                .as_deref()
                .map(|p| environment_block(Some(p), &[]))
                .transpose()?;
            Self::spawn_line(
                &build_command_line(shell),
                cwd,
                cols,
                rows,
                buffer,
                environment,
            )
        }

        pub fn spawn_command(
            program: &str,
            args: &[String],
            envs: &[(String, String)],
            cwd: &Path,
            cols: u16,
            rows: u16,
            buffer: Arc<Mutex<PtyBuffer>>,
        ) -> Result<Self> {
            let environment = if envs.is_empty() {
                None
            } else {
                Some(environment_block(None, envs)?)
            };
            Self::spawn_line(
                &build_argv_line(program, args),
                cwd,
                cols,
                rows,
                buffer,
                environment,
            )
        }

        fn spawn_line(
            command_line: &str,
            cwd: &Path,
            cols: u16,
            rows: u16,
            buffer: Arc<Mutex<PtyBuffer>>,
            environment: Option<Vec<u16>>,
        ) -> Result<Self> {
            unsafe {
                let mut input_read: HANDLE = null_mut();
                let mut input_write: HANDLE = null_mut();
                let mut output_read: HANDLE = null_mut();
                let mut output_write: HANDLE = null_mut();

                if CreatePipe(&mut input_read, &mut input_write, null(), 0) == 0 {
                    return Err(anyhow!("CreatePipe(input) failed"));
                }
                if CreatePipe(&mut output_read, &mut output_write, null(), 0) == 0 {
                    CloseHandle(input_read);
                    CloseHandle(input_write);
                    return Err(anyhow!("CreatePipe(output) failed"));
                }

                let size = COORD {
                    X: cols.clamp(20, 500) as i16,
                    Y: rows.clamp(5, 200) as i16,
                };
                let mut hpc: HPCON = 0;
                let hr = CreatePseudoConsole(size, input_read, output_write, 0, &mut hpc);
                CloseHandle(input_read);
                CloseHandle(output_write);
                if hr != S_OK {
                    CloseHandle(input_write);
                    CloseHandle(output_read);
                    return Err(anyhow!("CreatePseudoConsole failed with HRESULT {hr:#x}"));
                }

                let mut attr_size: usize = 0;
                InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut attr_size);
                let mut attr_buf = vec![0u8; attr_size.max(64)];
                let attr_list = attr_buf.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
                if InitializeProcThreadAttributeList(attr_list, 1, 0, &mut attr_size) == 0 {
                    ClosePseudoConsole(hpc);
                    CloseHandle(input_write);
                    CloseHandle(output_read);
                    return Err(anyhow!("InitializeProcThreadAttributeList failed"));
                }

                if UpdateProcThreadAttribute(
                    attr_list,
                    0,
                    PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize,
                    hpc as *const core::ffi::c_void,
                    size_of::<HPCON>(),
                    null_mut(),
                    null(),
                ) == 0
                {
                    DeleteProcThreadAttributeList(attr_list);
                    ClosePseudoConsole(hpc);
                    CloseHandle(input_write);
                    CloseHandle(output_read);
                    return Err(anyhow!("UpdateProcThreadAttribute failed"));
                }

                let mut si: STARTUPINFOEXW = zeroed();
                si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
                si.lpAttributeList = attr_list;
                // A launcher may itself have redirected stdio. Leave all three
                // handles to ConPTY instead of inheriting the launcher's pipes.
                si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
                si.StartupInfo.hStdInput = INVALID_HANDLE_VALUE;
                si.StartupInfo.hStdOutput = INVALID_HANDLE_VALUE;
                si.StartupInfo.hStdError = INVALID_HANDLE_VALUE;

                let mut pi: PROCESS_INFORMATION = zeroed();
                let mut cmd_wide = to_wide_null(OsStr::new(command_line));
                let cwd_wide = to_wide_null(cwd.as_os_str());

                let created = CreateProcessW(
                    null(),
                    cmd_wide.as_mut_ptr(),
                    null(),
                    null(),
                    0,
                    EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
                    environment
                        .as_ref()
                        .map_or(null(), |block| block.as_ptr().cast()),
                    cwd_wide.as_ptr(),
                    &si.StartupInfo,
                    &mut pi,
                );
                DeleteProcThreadAttributeList(attr_list);

                if created == 0 {
                    ClosePseudoConsole(hpc);
                    CloseHandle(input_write);
                    CloseHandle(output_read);
                    return Err(anyhow!("CreateProcessW failed for `{command_line}`"));
                }

                CloseHandle(pi.hThread);

                let reader_handle = SendHandle(output_read);
                std::thread::spawn(move || {
                    let handle = reader_handle;
                    let mut chunk = [0u8; 4096];
                    loop {
                        let mut read_bytes: u32 = 0;
                        let ok = ReadFile(
                            handle.0,
                            chunk.as_mut_ptr(),
                            chunk.len() as u32,
                            &mut read_bytes,
                            null_mut(),
                        );
                        if ok == 0 || read_bytes == 0 {
                            break;
                        }
                        buffer
                            .lock()
                            .unwrap()
                            .push_bytes(&chunk[..read_bytes as usize]);
                    }
                    CloseHandle(handle.0);
                });

                Ok(Self {
                    hpc: Some(SendHpcon(hpc)),
                    input_write: Some(SendHandle(input_write)),
                    process: Some(SendHandle(pi.hProcess)),
                })
            }
        }

        pub fn write(&mut self, data: &[u8]) -> Result<()> {
            let Some(handle) = self.input_write.as_ref() else {
                return Err(anyhow!("terminal input handle closed"));
            };
            if data.is_empty() {
                return Ok(());
            }
            let mut written_total = 0;
            while written_total < data.len() {
                let mut written: u32 = 0;
                let slice = &data[written_total..];
                let ok = unsafe {
                    WriteFile(
                        handle.0,
                        slice.as_ptr(),
                        slice.len() as u32,
                        &mut written,
                        null_mut(),
                    )
                };
                if ok == 0 || written == 0 {
                    return Err(anyhow!("WriteFile to ConPTY failed"));
                }
                written_total += written as usize;
            }
            Ok(())
        }

        pub fn resize(&mut self, cols: u16, rows: u16) -> Result<()> {
            if let Some(hpc) = self.hpc.as_ref() {
                let size = COORD {
                    X: cols.clamp(20, 500) as i16,
                    Y: rows.clamp(5, 200) as i16,
                };
                let hr = unsafe { ResizePseudoConsole(hpc.0, size) };
                if hr != S_OK {
                    return Err(anyhow!("ResizePseudoConsole failed ({hr:#x})"));
                }
            }
            Ok(())
        }

        pub fn is_running(&mut self) -> bool {
            let Some(proc_handle) = self.process.as_ref() else {
                return false;
            };
            let mut code: u32 = 0;
            let ok = unsafe { GetExitCodeProcess(proc_handle.0, &mut code) };
            ok != 0 && code == STILL_ACTIVE as u32
        }

        pub fn kill(&mut self) {
            unsafe {
                if let Some(hpc) = self.hpc.take() {
                    ClosePseudoConsole(hpc.0);
                }
                if let Some(input) = self.input_write.take() {
                    if input.0 != INVALID_HANDLE_VALUE && !input.0.is_null() {
                        CloseHandle(input.0);
                    }
                }
                if let Some(proc_handle) = self.process.take() {
                    let mut code: u32 = 0;
                    if GetExitCodeProcess(proc_handle.0, &mut code) != 0
                        && code == STILL_ACTIVE as u32
                    {
                        TerminateProcess(proc_handle.0, 0);
                    }
                    CloseHandle(proc_handle.0);
                }
            }
        }
    }

    impl Drop for ConPtySession {
        fn drop(&mut self) {
            self.kill();
        }
    }
}

#[cfg(unix)]
mod unix_pty {
    use super::*;
    use std::ffi::CStr;
    use std::os::unix::io::RawFd;
    use std::os::unix::process::CommandExt;
    use std::process::Command;

    pub struct UnixPtySession {
        master_fd: Option<RawFd>,
        child: std::process::Child,
    }

    impl UnixPtySession {
        pub fn spawn(
            shell: &str,
            cwd: &Path,
            cols: u16,
            rows: u16,
            buffer: Arc<Mutex<PtyBuffer>>,
            path: Option<OsString>,
        ) -> Result<Self> {
            Self::spawn_inner(shell, &[], &[], cwd, cols, rows, buffer, path)
        }

        pub fn spawn_command(
            program: &str,
            args: &[String],
            envs: &[(String, String)],
            cwd: &Path,
            cols: u16,
            rows: u16,
            buffer: Arc<Mutex<PtyBuffer>>,
        ) -> Result<Self> {
            Self::spawn_inner(program, args, envs, cwd, cols, rows, buffer, None)
        }

        fn spawn_inner(
            program: &str,
            args: &[String],
            envs: &[(String, String)],
            cwd: &Path,
            cols: u16,
            rows: u16,
            buffer: Arc<Mutex<PtyBuffer>>,
            path: Option<OsString>,
        ) -> Result<Self> {
            unsafe {
                let master = libc::posix_openpt(libc::O_RDWR | libc::O_NOCTTY | libc::O_CLOEXEC);
                if master < 0 {
                    return Err(anyhow!("posix_openpt failed"));
                }
                if libc::grantpt(master) != 0 || libc::unlockpt(master) != 0 {
                    libc::close(master);
                    return Err(anyhow!("grantpt/unlockpt failed"));
                }
                let name_ptr = libc::ptsname(master);
                if name_ptr.is_null() {
                    libc::close(master);
                    return Err(anyhow!("ptsname failed"));
                }
                let slave_name = CStr::from_ptr(name_ptr).to_owned();
                let slave = libc::open(
                    slave_name.as_ptr(),
                    libc::O_RDWR | libc::O_NOCTTY | libc::O_CLOEXEC,
                );
                if slave < 0 {
                    libc::close(master);
                    return Err(anyhow!("open slave pty failed"));
                }

                let ws = libc::winsize {
                    ws_row: rows.clamp(5, 200),
                    ws_col: cols.clamp(20, 500),
                    ws_xpixel: 0,
                    ws_ypixel: 0,
                };
                if libc::ioctl(master, libc::TIOCSWINSZ as _, &ws) < 0 {
                    let err = std::io::Error::last_os_error();
                    libc::close(slave);
                    libc::close(master);
                    return Err(err.into());
                }

                let mut cmd = Command::new(program);
                cmd.args(args);
                if let Some(path) = path {
                    cmd.env("PATH", path);
                }
                for (k, v) in envs {
                    cmd.env(k, v);
                }
                cmd.current_dir(cwd)
                    .env("TERM", "xterm-256color")
                    .env("COLORTERM", "truecolor");

                cmd.pre_exec(move || {
                    if libc::setsid() < 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                    if libc::ioctl(slave, libc::TIOCSCTTY as _, 0) < 0
                        || libc::dup2(slave, 0) < 0
                        || libc::dup2(slave, 1) < 0
                        || libc::dup2(slave, 2) < 0
                    {
                        return Err(std::io::Error::last_os_error());
                    }
                    if slave > 2 {
                        libc::close(slave);
                    }
                    libc::close(master);
                    Ok(())
                });

                let mut child = match cmd.spawn() {
                    Ok(c) => c,
                    Err(e) => {
                        libc::close(slave);
                        libc::close(master);
                        return Err(e.into());
                    }
                };
                libc::close(slave);

                let read_fd = libc::fcntl(master, libc::F_DUPFD_CLOEXEC, 3);
                if read_fd < 0 {
                    let err = std::io::Error::last_os_error();
                    libc::close(master);
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(err.into());
                } else {
                    std::thread::spawn(move || {
                        let mut chunk = [0u8; 4096];
                        loop {
                            let n = libc::read(
                                read_fd,
                                chunk.as_mut_ptr() as *mut libc::c_void,
                                chunk.len(),
                            );
                            if n <= 0 {
                                break;
                            }
                            buffer.lock().unwrap().push_bytes(&chunk[..n as usize]);
                        }
                        libc::close(read_fd);
                    });
                }

                Ok(Self {
                    master_fd: Some(master),
                    child,
                })
            }
        }

        pub fn write(&mut self, data: &[u8]) -> Result<()> {
            let Some(fd) = self.master_fd else {
                return Err(anyhow!("pty closed"));
            };
            let mut offset = 0;
            while offset < data.len() {
                let n = unsafe {
                    libc::write(
                        fd,
                        data[offset..].as_ptr() as *const libc::c_void,
                        data.len() - offset,
                    )
                };
                if n <= 0 {
                    return Err(anyhow!("pty write failed"));
                }
                offset += n as usize;
            }
            Ok(())
        }

        pub fn resize(&mut self, cols: u16, rows: u16) -> Result<()> {
            if let Some(fd) = self.master_fd {
                let ws = libc::winsize {
                    ws_row: rows.clamp(5, 200),
                    ws_col: cols.clamp(20, 500),
                    ws_xpixel: 0,
                    ws_ypixel: 0,
                };
                unsafe {
                    if libc::ioctl(fd, libc::TIOCSWINSZ as _, &ws) < 0 {
                        return Err(std::io::Error::last_os_error().into());
                    }
                }
            }
            Ok(())
        }

        pub fn is_running(&mut self) -> bool {
            self.child.try_wait().ok().flatten().is_none()
        }

        pub fn kill(&mut self) {
            if let Some(fd) = self.master_fd.take() {
                unsafe {
                    libc::close(fd);
                }
            }
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    impl Drop for UnixPtySession {
        fn drop(&mut self) {
            self.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(any(windows, unix))]
    #[test]
    fn terminal_path_is_child_only() -> Result<()> {
        let original = std::env::var_os("PATH");
        let dir = tempfile::tempdir()?;
        let buffer = Arc::new(Mutex::new(PtyBuffer::default()));
        let (shell, command) = if cfg!(windows) {
            ("cmd", "echo %PATH%\r")
        } else {
            ("/bin/sh", "echo \"$PATH\"\n")
        };
        let marker = "dsh-child-path-only";
        let mut pty = PtyBackend::spawn_with_path(
            shell,
            dir.path(),
            80,
            24,
            Arc::clone(&buffer),
            Some(marker.into()),
        )?;
        pty.write(command.as_bytes())?;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
        while !buffer.lock().unwrap().snapshot().contains(marker) {
            anyhow::ensure!(std::time::Instant::now() < deadline, "missing child PATH");
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        assert_eq!(std::env::var_os("PATH"), original);
        Ok(())
    }

    #[test]
    fn pty_buffer_preserves_utf8_across_splits_and_offsets() {
        let mut buf = PtyBuffer::default();
        let text = "你好世界\r\nPS> ";
        let bytes = text.as_bytes();
        buf.push_bytes(&bytes[..2]);
        buf.push_bytes(&bytes[2..]);
        assert_eq!(buf.snapshot(), text);
        let (off1, chunk1, reset1) = buf.read_since(0);
        assert!(!reset1);
        assert_eq!(chunk1, text);
        assert_eq!(off1, bytes.len() as u64);
        let (off2, chunk2, reset2) = buf.read_since(off1);
        assert!(!reset2);
        assert!(chunk2.is_empty());
        assert_eq!(off2, off1);
    }
}

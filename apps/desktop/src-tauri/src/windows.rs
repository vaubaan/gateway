//! What the shell does its own way on Windows (ADR windows-app-is-a-per-user-nsis-installer-signed-later):
//!
//! - the key reaches the server over a named pipe, the path it reads its key file from:
//!   there is no `/dev/stdin`. Only the server this shell started gets it: the pipe
//!   takes one client, and the key is written only when that client is the server's
//!   process;
//! - the server is stopped with Ctrl+C on its console (Next's SIGINT handler closes it):
//!   there is no SIGTERM. It is started with a console of its own and no window, and the
//!   shell swallows the Ctrl+C that comes back to it;
//! - a server a killed shell left running is found by its executable, the app's own
//!   `node.exe`, then stopped the same way.

use std::ffi::OsString;
use std::fs;
use std::os::windows::ffi::OsStringExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::ptr::{null, null_mut};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use windows_sys::core::BOOL;
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_PIPE_CONNECTED, GENERIC_READ, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FlushFileBuffers, WriteFile, FILE_FLAG_FIRST_PIPE_INSTANCE, OPEN_EXISTING, PIPE_ACCESS_OUTBOUND,
};
use windows_sys::Win32::System::Console::{
    AttachConsole, FreeConsole, GenerateConsoleCtrlEvent, SetConsoleCtrlHandler, CTRL_BREAK_EVENT, CTRL_C_EVENT,
};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, GetNamedPipeClientProcessId, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE,
    PIPE_WAIT,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject, CREATE_NO_WINDOW,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
};

/// The variables of the system a Node process needs on Windows, kept although the shell
/// clears the environment: without `SystemRoot` its network stack does not start.
pub const KEPT_VARIABLES: [&str; 4] = ["SystemRoot", "WINDIR", "TEMP", "TMP"];

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

/// A console of its own for the server, without a window: none opens beside the app, and
/// the shell has a console to send Ctrl+C to.
pub fn without_window(command: &mut Command) {
    command.creation_flags(CREATE_NO_WINDOW);
}

/// The pipe the server reads its key from, under a name nobody can guess.
pub struct KeyPipe {
    name: String,
    handle: HANDLE,
}

// The handle is used by one thread at a time: made here, then moved into `serve`'s thread.
unsafe impl Send for KeyPipe {}

impl KeyPipe {
    pub fn new() -> Result<KeyPipe, String> {
        let mut bytes = [0u8; 16];
        getrandom::getrandom(&mut bytes).map_err(|e| e.to_string())?;
        let suffix: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let name = format!(r"\\.\pipe\com.vaubaan.desktop-key-{suffix}");
        let handle = unsafe {
            CreateNamedPipeW(
                wide(&name).as_ptr(),
                PIPE_ACCESS_OUTBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
                PIPE_TYPE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                1,
                4096,
                0,
                0,
                null(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            return Err(format!(
                "Cannot open a pipe to hand the key to the gateway: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(KeyPipe { name, handle })
    }

    /// The path the server reads its key file from.
    pub fn path(&self) -> &str {
        &self.name
    }

    /// Waits for the server to open the pipe, checks that the client is its process,
    /// writes the key, then closes the pipe: the server reads to the end.
    pub fn serve(self, server: u32, key: String) -> JoinHandle<Result<(), String>> {
        thread::spawn(move || {
            let pipe = self;
            let connected = unsafe { ConnectNamedPipe(pipe.handle, null_mut()) } != 0
                || unsafe { GetLastError() } == ERROR_PIPE_CONNECTED;
            if !connected {
                return Err(format!(
                    "The gateway did not open the key's pipe: {}",
                    std::io::Error::last_os_error()
                ));
            }
            let mut client = 0u32;
            if unsafe { GetNamedPipeClientProcessId(pipe.handle, &mut client) } == 0 || client != server {
                return Err(format!(
                    "A process other than the gateway (pid {client}) opened the pipe the key goes through: the key was not handed over. Open Vaubaan again."
                ));
            }
            let bytes = format!("{key}\n").into_bytes();
            let mut written = 0u32;
            let ok = unsafe {
                WriteFile(
                    pipe.handle,
                    bytes.as_ptr(),
                    bytes.len() as u32,
                    &mut written,
                    null_mut(),
                )
            } != 0;
            if !ok || written as usize != bytes.len() {
                return Err(format!(
                    "Cannot hand the key to the gateway: {}",
                    std::io::Error::last_os_error()
                ));
            }
            // Returns once the server has read it all.
            unsafe { FlushFileBuffers(pipe.handle) };
            Ok(())
        })
    }

    /// Ends a `serve` still waiting for a server that stopped before opening the pipe:
    /// the shell connects itself, and `serve` refuses it.
    pub fn release(name: &str) {
        let handle = unsafe {
            CreateFileW(
                wide(name).as_ptr(),
                GENERIC_READ,
                0,
                null(),
                OPEN_EXISTING,
                0,
                null_mut(),
            )
        };
        if handle != INVALID_HANDLE_VALUE {
            unsafe { CloseHandle(handle) };
        }
    }
}

impl Drop for KeyPipe {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.handle) };
    }
}

/// Sends Ctrl+C to the console of process `pid`; `None` when it could not be sent. The
/// event reaches every process attached to that console, the shell too, which swallows it
/// (`swallow`). The shell stays attached, its handler in place, until the returned guard
/// is dropped: drop it only once the process has ended, so the event can no longer reach
/// a shell that let go of the console and lost its handler with it (seen in CI: the shell
/// ended with 0xC000013A when it let go right after sending).
pub fn interrupt(pid: u32) -> Option<Attached> {
    unsafe {
        // A debug build runs with a console of its own: it lets go of it first.
        FreeConsole();
        if AttachConsole(pid) == 0 {
            return None;
        }
        // After attaching: attaching resets the handlers, so one set before would be gone.
        SetConsoleCtrlHandler(Some(swallow), 1);
        if GenerateConsoleCtrlEvent(CTRL_C_EVENT, 0) == 0 {
            FreeConsole();
            return None;
        }
    }
    Some(Attached)
}

/// The shell attached to a server's console; dropping it lets go of the console.
pub struct Attached;

impl Drop for Attached {
    fn drop(&mut self) {
        unsafe { FreeConsole() };
    }
}

/// The shell's answer to Ctrl+C and Ctrl+Break: handled, so Windows' default handler does
/// not end the shell when the Ctrl+C it sent a server comes back to it, whenever it
/// arrives. A handler, not `SetConsoleCtrlHandler(None, TRUE)`: the processes the shell
/// starts would inherit that, and could then be stopped only by a kill.
unsafe extern "system" fn swallow(event: u32) -> BOOL {
    BOOL::from(event == CTRL_C_EVENT || event == CTRL_BREAK_EVENT)
}

/// Stops the server a previous shell started and left running, only when its
/// executable is this app's Node.
pub fn stop_left_over(pid_path: &Path, node: &Path, timeout: Duration) {
    let Some(pid) = fs::read_to_string(pid_path)
        .ok()
        .and_then(|text| text.trim().parse::<u32>().ok())
        .filter(|pid| *pid > 4)
    else {
        return;
    };
    let _ = fs::remove_file(pid_path);
    let handle = unsafe {
        OpenProcess(
            PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | PROCESS_SYNCHRONIZE,
            0,
            pid,
        )
    };
    if handle.is_null() {
        return;
    }
    if executable(handle).is_some_and(|image| same_path(&image, node)) {
        let asked = interrupt(pid);
        let stopped =
            asked.is_some() && unsafe { WaitForSingleObject(handle, timeout.as_millis() as u32) } == WAIT_OBJECT_0;
        if !stopped {
            unsafe {
                TerminateProcess(handle, 1);
                WaitForSingleObject(handle, 5_000);
            }
        }
        // Only now that the process has ended.
        drop(asked);
    }
    unsafe { CloseHandle(handle) };
}

fn executable(handle: HANDLE) -> Option<PathBuf> {
    let mut buffer = [0u16; 1024];
    let mut length = buffer.len() as u32;
    if unsafe { QueryFullProcessImageNameW(handle, 0, buffer.as_mut_ptr(), &mut length) } == 0 {
        return None;
    }
    Some(PathBuf::from(OsString::from_wide(&buffer[..length as usize])))
}

fn same_path(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy())
}

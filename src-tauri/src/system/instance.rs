use crate::{contract::AppError, storage::io_error, system::open_files};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::{
    Win32::{
        Foundation::*,
        Security::{Authorization::*, *},
        Storage::FileSystem::*,
        System::{Pipes::*, Threading::*},
    },
    core::{PCWSTR, PWSTR},
};
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
/// The only two handoff messages: SHOW, or OPEN + u32 LE body length + NUL-separated UTF-8 paths.
const SHOW: &[u8] = b"SHOW";
const OPEN: &[u8] = b"OPEN";
/// Room for a full Windows command line (32767 UTF-16 units) in UTF-8.
const MAX_BODY: usize = 128 * 1024;
const MAX_MESSAGE: usize = OPEN.len() + 4 + MAX_BODY;

fn encode(paths: &[String]) -> Vec<u8> {
    let mut body = String::new();
    for path in paths {
        if body.len() + 1 + path.len() > MAX_BODY {
            log::warn!("Too many files for one handoff; the rest are dropped");
            break;
        }
        if !body.is_empty() {
            body.push('\0');
        }
        body.push_str(path);
    }
    if body.is_empty() {
        return SHOW.to_vec();
    }
    [OPEN, &(body.len() as u32).to_le_bytes(), body.as_bytes()].concat()
}
/// The paths to open (none for SHOW), or None for anything malformed.
fn decode(message: &[u8]) -> Option<Vec<String>> {
    if message == SHOW {
        return Some(Vec::new());
    }
    let (length, body) = message.strip_prefix(OPEN)?.split_first_chunk::<4>()?;
    if body.len() > MAX_BODY || u32::from_le_bytes(*length) as usize != body.len() {
        return None;
    }
    let paths: Vec<String> = std::str::from_utf8(body)
        .ok()?
        .split('\0')
        .map(Into::into)
        .collect();
    paths
        .iter()
        .all(|path| open_files::accepts(path))
        .then_some(paths)
}
/// One message from the connected client, waiting briefly for a slow one.
fn receive(pipe: &Handle) -> Option<Vec<u8>> {
    let deadline = Instant::now() + Duration::from_millis(250);
    let mut bytes = vec![0u8; MAX_MESSAGE + 1];
    loop {
        let mut count = 0;
        match unsafe { ReadFile(pipe.raw(), Some(&mut bytes), Some(&mut count), None) } {
            Ok(()) => {
                bytes.truncate(count as usize);
                return Some(bytes);
            }
            // Larger than any valid message; never parse its tail as another one.
            Err(e) if e.code() == ERROR_MORE_DATA.to_hresult() => return None,
            Err(_) if Instant::now() >= deadline => return None,
            Err(_) => std::thread::sleep(Duration::from_millis(5)),
        }
    }
}
struct Handle(HANDLE);
impl Handle {
    fn raw(&self) -> HANDLE {
        self.0
    }
}
// Owned kernel handles may be transferred between threads; closed exactly once.
unsafe impl Send for Handle {}
unsafe impl Sync for Handle {}
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}
pub struct Instance {
    _mutex: Handle,
    stop: Arc<AtomicBool>,
    away: Arc<AtomicBool>,
    worker: Option<std::thread::JoinHandle<()>>,
}
impl Drop for Instance {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
struct Security(PSECURITY_DESCRIPTOR);
impl Security {
    fn attributes(&self) -> SECURITY_ATTRIBUTES {
        SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: self.0.0,
            bInheritHandle: false.into(),
        }
    }
}
impl Drop for Security {
    fn drop(&mut self) {
        unsafe {
            let _ = LocalFree(Some(HLOCAL(self.0.0)));
        }
    }
}
fn security() -> Result<Security, AppError> {
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).map_err(io_error)?;
        let token = Handle(token);
        let mut size = 0;
        let _ = GetTokenInformation(token.0, TokenUser, None, 0, &mut size);
        let mut buffer = vec![0u64; (size as usize).div_ceil(8)];
        GetTokenInformation(
            token.0,
            TokenUser,
            Some(buffer.as_mut_ptr().cast()),
            size,
            &mut size,
        )
        .map_err(io_error)?;
        let user = &*buffer.as_ptr().cast::<TOKEN_USER>();
        let mut sid = PWSTR::null();
        ConvertSidToStringSidW(user.User.Sid, &mut sid).map_err(io_error)?;
        let text = sid.to_string().map_err(io_error)?;
        let _ = LocalFree(Some(HLOCAL(sid.0.cast())));
        let sddl = wide(&format!("D:P(A;;GA;;;{text})"));
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            PCWSTR(sddl.as_ptr()),
            SDDL_REVISION_1,
            &mut descriptor,
            None,
        )
        .map_err(io_error)?;
        Ok(Security(descriptor))
    }
}
/// Local named pipe + user-only DACL. One bounded message per launch: see encode/decode.
fn listen(pipe_name: &[u16]) -> Result<Handle, AppError> {
    let descriptor = security()?;
    let pipe = unsafe {
        CreateNamedPipeW(
            PCWSTR(pipe_name.as_ptr()),
            PIPE_ACCESS_INBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_NOWAIT | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            0,
            MAX_MESSAGE as u32,
            0,
            Some(&descriptor.attributes()),
        )
    };
    if pipe == INVALID_HANDLE_VALUE {
        return Err(io_error(windows::core::Error::from_thread()));
    }
    Ok(Handle(pipe))
}
/// One attempt to give `message` to the running instance.
fn hand_over(pipe_name: &[u16], message: &[u8]) -> bool {
    let Ok(pipe) = (unsafe {
        CreateFileW(
            PCWSTR(pipe_name.as_ptr()),
            GENERIC_WRITE.0,
            FILE_SHARE_NONE,
            None,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            None,
        )
    }) else {
        return false;
    };
    let pipe = Handle(pipe);
    // The newly launched foreground process can transfer its focus permission
    // to this profile's pipe server before asking that server to show its window.
    let mut server_pid = 0;
    if unsafe { GetNamedPipeServerProcessId(pipe.raw(), &mut server_pid) }.is_ok() {
        let _ = unsafe {
            windows::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(server_pid)
        };
    }
    let mut written = 0;
    // A failed write means the server gave up on us: connect again.
    unsafe { WriteFile(pipe.raw(), Some(message), Some(&mut written), None) }.is_ok()
        && written as usize == message.len()
}
impl Instance {
    /// False: this instance is closing. Later launches wait for it to exit and then start on their
    /// own, or are handed over after all once it accepts again.
    pub fn accept(&self, accept: bool) {
        self.away.store(!accept, Ordering::Release);
    }
    /// The first instance keeps the profile and receives later launches through `on_launch`, with
    /// the book paths they were given. A later instance hands over `paths` and gets None.
    pub fn acquire(
        key: &str,
        paths: &[String],
        on_launch: impl Fn(Vec<String>) + Send + 'static,
    ) -> Result<Option<Self>, AppError> {
        let descriptor = security()?;
        let attributes = descriptor.attributes();
        let mutex_name = wide(&format!(r"Local\{key}"));
        let mut session = 0;
        unsafe { ProcessIdToSessionId(GetCurrentProcessId(), &mut session) }.map_err(io_error)?;
        let pipe_name = wide(&format!(r"\\.\pipe\{key}.{session}"));
        let message = encode(paths);
        // Explorer starts one process per selected file, and they queue for the single pipe. An
        // instance that is closing takes no more launches, but holds the profile until it exits,
        // for 3 s at most: wait for that and take over.
        let deadline = Instant::now() + Duration::from_secs(5);
        let mutex = loop {
            let mutex = Handle(
                unsafe { CreateMutexW(Some(&attributes), false, PCWSTR(mutex_name.as_ptr())) }
                    .map_err(io_error)?,
            );
            if unsafe { GetLastError() } != ERROR_ALREADY_EXISTS {
                break mutex;
            }
            // Our own handle would keep the name alive after the other process is gone.
            drop(mutex);
            if hand_over(&pipe_name, &message) {
                return Ok(None);
            }
            if Instant::now() >= deadline {
                return Err(io_error("Existing profile instance did not accept handoff"));
            }
            std::thread::sleep(Duration::from_millis(25));
        };
        let mut pipe = Some(listen(&pipe_name)?);
        let stop = Arc::new(AtomicBool::new(false));
        let away = Arc::new(AtomicBool::new(false));
        let (thread_stop, thread_away) = (stop.clone(), away.clone());
        let closed =
            move || thread_stop.load(Ordering::Acquire) || thread_away.load(Ordering::Acquire);
        let thread_stop = stop.clone();
        let worker = std::thread::spawn(move || {
            while !thread_stop.load(Ordering::Acquire) {
                // Closing: without the pipe later launches fail to connect, wait and take over.
                if closed() {
                    pipe = None;
                } else if pipe.is_none() {
                    pipe = listen(&pipe_name)
                        .inspect_err(|e| log::warn!("Launches are not received: {e}"))
                        .ok();
                }
                // Without a client this succeeds once after each disconnect (the pipe listens
                // again), then fails with ERROR_PIPE_LISTENING. Disconnecting in those states
                // could cut off a client that is just arriving.
                if let Some(pipe) = &pipe
                    && unsafe { ConnectNamedPipe(pipe.raw(), None) }.is_err_and(|e| {
                        e.code() == ERROR_PIPE_CONNECTED.to_hresult()
                            || e.code() == ERROR_NO_DATA.to_hresult()
                    })
                    // Closing since: the client is left unread.
                    && !closed()
                {
                    let message = receive(pipe);
                    unsafe {
                        let _ = DisconnectNamedPipe(pipe.raw());
                    }
                    match message.as_deref().and_then(decode) {
                        Some(paths) => on_launch(paths),
                        None => log::warn!("Ignored a malformed instance handoff"),
                    }
                }
                std::thread::sleep(Duration::from_millis(25));
            }
        });
        Ok(Some(Self {
            _mutex: mutex,
            stop,
            away,
            worker: Some(worker),
        }))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::Profile;
    #[test]
    fn same_profile_handoff_is_bounded_and_mutex_released() {
        let temp = tempfile::Builder::new()
            .prefix("ereader-test-")
            .tempdir()
            .unwrap();
        let profile = Profile::resolve(
            Some(temp.path().join("profile").into_os_string()),
            || panic!(),
        )
        .unwrap();
        let (send, receive) = std::sync::mpsc::channel();
        let first = Instance::acquire(&profile.key(), &[], move |paths| {
            send.send(paths).unwrap();
        })
        .unwrap()
        .unwrap();
        let long = format!(r"C:\Books\{}.epub", "三".repeat(200));
        let launches = [
            vec![],
            vec![r"C:\Books\三体.txt".into(), r"\\nas\books\b.EPUB".into()],
            vec![long; 100],
        ];
        for paths in launches {
            assert!(
                Instance::acquire(&profile.key(), &paths, |_| panic!(
                    "Secondary cannot become receiver"
                ))
                .unwrap()
                .is_none()
            );
            let received = receive.recv_timeout(Duration::from_secs(20)).unwrap();
            assert_eq!(received, paths);
        }
        drop(first);
        assert!(
            Instance::acquire(&profile.key(), &[], |_| {})
                .unwrap()
                .is_some()
        );
    }
    #[test]
    fn a_launch_while_closing_waits_and_takes_over() {
        let key = format!("ereader-test-closing-{}", std::process::id());
        let (send, receive) = std::sync::mpsc::channel();
        let closing = Instance::acquire(&key, &[], move |paths| send.send(paths).unwrap())
            .unwrap()
            .unwrap();
        closing.accept(false);
        std::thread::sleep(Duration::from_millis(60));
        let started = Instant::now();
        let relaunch = {
            let key = key.clone();
            std::thread::spawn(move || Instance::acquire(&key, &[], |_| {}).unwrap())
        };
        std::thread::sleep(Duration::from_millis(400));
        drop(closing); // the old process exits
        assert!(relaunch.join().unwrap().is_some(), "nobody is left running");
        assert!(started.elapsed() >= Duration::from_millis(400));
        assert!(receive.try_recv().is_err(), "the dying window was woken up");
    }
    #[test]
    fn a_launch_is_handed_over_after_all_when_the_closing_is_called_off() {
        let key = format!("ereader-test-back-{}", std::process::id());
        let (send, receive) = std::sync::mpsc::channel();
        let first = Instance::acquire(&key, &[], move |paths| send.send(paths).unwrap())
            .unwrap()
            .unwrap();
        first.accept(false);
        std::thread::sleep(Duration::from_millis(60));
        let paths = vec![r"C:\Books\a.epub".to_string()];
        let launch = {
            let (key, paths) = (key.clone(), paths.clone());
            std::thread::spawn(move || Instance::acquire(&key, &paths, |_| {}).unwrap())
        };
        std::thread::sleep(Duration::from_millis(400));
        assert!(receive.try_recv().is_err());
        first.accept(true);
        assert!(launch.join().unwrap().is_none(), "only one instance runs");
        let received = receive.recv_timeout(Duration::from_secs(20)).unwrap();
        assert_eq!(received, paths);
    }
    #[test]
    fn simultaneous_launches_all_hand_over() {
        let key = format!("ereader-test-burst-{}", std::process::id());
        let (send, receive) = std::sync::mpsc::channel();
        let _first = Instance::acquire(&key, &[], move |paths| send.send(paths).unwrap())
            .unwrap()
            .unwrap();
        let path = |i: i32| format!(r"C:\Books\{i:02}.epub");
        let launches: Vec<_> = (0..15)
            .map(|i| {
                let (key, paths) = (key.clone(), [path(i)]);
                std::thread::spawn(move || Instance::acquire(&key, &paths, |_| {}).unwrap())
            })
            .collect();
        for launch in launches {
            assert!(launch.join().unwrap().is_none());
        }
        let mut received: Vec<_> = (0..15)
            .flat_map(|_| receive.recv_timeout(Duration::from_secs(20)).unwrap())
            .collect();
        received.sort();
        assert_eq!(received, (0..15).map(path).collect::<Vec<_>>());
    }
    #[test]
    fn handoff_messages_are_bounded_and_length_checked() {
        let paths = [r"C:\a.epub".to_string(), r"D:\b c.txt".to_string()];
        let message = encode(&paths);
        assert_eq!(decode(&message).unwrap(), paths);
        assert_eq!(encode(&[]), SHOW);
        assert_eq!(decode(SHOW).unwrap(), Vec::<String>::new());
        let open = |body: &[u8]| {
            let length = (body.len() as u32).to_le_bytes();
            [OPEN, &length, body].concat()
        };
        for bad in [
            b"".to_vec(),
            b"SHOW ".to_vec(),
            b"OPEN".to_vec(),
            message[..message.len() - 1].to_vec(),
            [&message[..], b"x"].concat(),
            open(b""),
            open(b"C:\\a.epub\0"),
            open(b"a.epub"),
            open(b"C:\\a.exe"),
            open(b"C:\\\xff.epub"),
        ] {
            assert!(decode(&bad).is_none(), "{bad:?}");
        }
        let long = format!(r"C:\{}.epub", "a".repeat(1000));
        let full = encode(&vec![long.clone(); 1000]);
        assert!(full.len() <= MAX_MESSAGE);
        let kept = decode(&full).unwrap();
        assert!(kept.len() > 100 && kept.iter().all(|path| *path == long));
        let oversize = vec!["C:\\a.epub"; MAX_BODY / 10 + 1].join("\0");
        assert!(decode(&open(oversize.as_bytes())).is_none());
    }
    #[test]
    fn different_profiles_run_independently() {
        let temp = tempfile::Builder::new()
            .prefix("ereader-test-")
            .tempdir()
            .unwrap();
        let a =
            Profile::resolve(Some(temp.path().join("a").into_os_string()), || panic!()).unwrap();
        let b =
            Profile::resolve(Some(temp.path().join("b").into_os_string()), || panic!()).unwrap();
        let _a = Instance::acquire(&a.key(), &[], |_| {}).unwrap().unwrap();
        let _b = Instance::acquire(&b.key(), &[], |_| {}).unwrap().unwrap();
    }
}

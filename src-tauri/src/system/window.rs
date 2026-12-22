use crate::{
    contract::{AppError, ErrorCode, WindowState, event},
    storage::{atomic_write, io_error},
    system::placement::{self, Display, Opening, Saved},
};
use std::{
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
const DEADLINE: Duration = Duration::from_millis(3000);
#[derive(Default)]
pub struct Lifecycle {
    closing: Mutex<Closing>,
    pub last: Mutex<Option<WindowState>>,
    geometry: Mutex<Option<serde_json::Value>>,
    writing: Mutex<()>,
    saver: Debounce,
}
/// Closing is asked for first. The page answers: it ends the app, or it calls the closing off because
/// a note could not be saved. Only a page that does not answer in time has no say.
#[derive(Default)]
struct Closing {
    phase: Phase,
    /// Counts the requests, so that the deadline of one that was called off ends nothing.
    request: u32,
}
#[derive(Default, Clone, Copy, PartialEq, Debug)]
enum Phase {
    #[default]
    Open,
    Asked,
    /// Decided: nothing brings the app back from here.
    Ending,
}
impl Closing {
    /// The request a deadline has to be started for; None while the app is closing already.
    fn enter(&mut self, phase: Phase) -> Option<u32> {
        let first = self.phase == Phase::Open;
        if first {
            self.request = self.request.wrapping_add(1);
        }
        if self.phase != Phase::Ending {
            self.phase = phase;
        }
        first.then_some(self.request)
    }
    fn call_off(&mut self) -> bool {
        let asked = self.phase == Phase::Asked;
        if asked {
            self.phase = Phase::Open;
        }
        asked
    }
    /// The deadline of `request` has come: does it end the process?
    fn ends(&self, request: u32) -> bool {
        self.phase != Phase::Open && self.request == request
    }
}
/// Runs a job once things have been quiet for a while, on one thread at a time.
#[derive(Default)]
struct Debounce {
    changes: AtomicU32,
    waiting: AtomicBool,
}
impl Debounce {
    /// Records a change. True: the caller must start a thread that calls `settle`, then saves.
    fn changed(&self) -> bool {
        self.changes.fetch_add(1, Ordering::AcqRel);
        !self.waiting.swap(true, Ordering::AcqRel)
    }
    /// Blocks until `quiet` passes without a change. Later changes start a new wait.
    fn settle(&self, quiet: Duration) {
        loop {
            let seen = self.changes.load(Ordering::Acquire);
            std::thread::sleep(quiet);
            if self.changes.load(Ordering::Acquire) == seen {
                self.waiting.store(false, Ordering::Release);
                return;
            }
        }
    }
}
/// The window (or anything in it) is what the user is working in. Tao's own `is_focused` is false
/// whenever the keyboard focus is inside WebView2, which is nearly always.
fn is_focused(window: &WebviewWindow) -> tauri::Result<bool> {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        Ok(unsafe { GetForegroundWindow() }.0 == window.hwnd()?.0)
    }
    #[cfg(not(windows))]
    window.is_focused()
}
/// Tao reports a move to the maximized place before it knows that the window is maximized; asking
/// Windows keeps that rectangle out of the saved normal geometry.
fn is_maximized(window: &WebviewWindow) -> bool {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::IsZoomed};
        return unsafe { IsZoomed(HWND(hwnd.0)) }.as_bool();
    }
    window.is_maximized().unwrap_or(false)
}
pub fn state(window: &WebviewWindow) -> Result<WindowState, AppError> {
    let map = |e| AppError::new(ErrorCode::Internal, format!("{e}"));
    Ok(WindowState {
        maximized: window.is_maximized().map_err(map)?,
        minimized: window.is_minimized().map_err(map)?,
        fullscreen: window.is_fullscreen().map_err(map)?,
        focused: is_focused(window).map_err(map)?,
        visible: window.is_visible().map_err(map)?,
        scale_factor: window.scale_factor().map_err(map)?,
    })
}
pub fn publish(window: &WebviewWindow) {
    if let Ok(current) = state(window) {
        capture_geometry(window, &current);
        let lifecycle = window.state::<Lifecycle>();
        if let Ok(mut last) = lifecycle.last.lock()
            && last.as_ref() != Some(&current)
        {
            *last = Some(current.clone());
            if let Err(e) = window.emit(event::WINDOW_STATE_CHANGED, current) {
                log::warn!("window state event: {e}");
            }
        }
    }
}
pub fn save(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main")
        && let Ok(current) = state(&window)
    {
        capture_geometry(&window, &current);
    }
    save_captured(app);
}
/// Writes the last known geometry without asking the window, so it also works while the event
/// loop is being torn down.
fn save_captured(app: &AppHandle) {
    let Some(runtime) = app.try_state::<crate::AppState>() else {
        return;
    };
    let lifecycle = app.state::<Lifecycle>();
    // One writer at a time: they share a temporary file. Taken before reading the geometry, so the
    // newest one is written last; the geometry lock itself is never held during disk work, because
    // the window thread needs it on every move.
    let _writing = lifecycle.writing.lock();
    let geometry = lifecycle.geometry.lock().ok().and_then(|g| g.clone());
    let result = geometry.map_or(Ok(()), |value| {
        atomic_write(&runtime.profile.window_state, &value)
    });
    if let Err(e) = result {
        log::warn!("window state save: {e}");
    }
}
/// The event loop is ending. After app_quit everything is saved already; when Windows logs off or
/// restarts this is the only notice, and the process ends as soon as it returns.
pub fn exiting(app: &AppHandle) {
    save_captured(app);
    if let Some(runtime) = app.try_state::<crate::AppState>() {
        runtime.library.close();
        runtime.library.checkpoint();
    }
    log::logger().flush();
}
fn capture_geometry(window: &WebviewWindow, current: &WindowState) {
    if current.minimized || current.fullscreen {
        return;
    }
    // Read native state before taking our lock: dispatch can pump window events.
    let maximized = is_maximized(window);
    let normal = if !maximized {
        match (
            window.inner_size(),
            window.outer_position(),
            window.current_monitor(),
        ) {
            (Ok(size), Ok(pos), Ok(monitor)) => Some(normal_geometry(
                size,
                pos,
                current.scale_factor,
                monitor.map(|m| *m.position()),
            )),
            _ => None,
        }
    } else {
        None
    };
    let lifecycle = window.state::<Lifecycle>();
    let changed = if let Ok(mut geometry) = lifecycle.geometry.lock() {
        let before = geometry.clone();
        if let Some(normal) = normal {
            *geometry = Some(normal);
        }
        if let Some(value) = geometry.as_mut() {
            value["maximized"] = serde_json::json!(maximized);
        }
        *geometry != before
    } else {
        false
    };
    // A crash, a power cut or a forced shutdown must not cost more than the last second.
    if changed && lifecycle.saver.changed() {
        let app = window.app_handle().clone();
        std::thread::spawn(move || {
            app.state::<Lifecycle>()
                .saver
                .settle(Duration::from_secs(1));
            save_captured(&app);
        });
    }
}
/// The window-state.json record of a window that is not maximized; see `placement::Saved`.
fn normal_geometry(
    size: tauri::PhysicalSize<u32>,
    position: tauri::PhysicalPosition<i32>,
    scale: f64,
    monitor: Option<tauri::PhysicalPosition<i32>>,
) -> serde_json::Value {
    serde_json::json!({
        "width": size.width,
        "height": size.height,
        "x": position.x,
        "y": position.y,
        "scaleFactor": scale,
        "monitor": monitor,
        "maximized": false,
    })
}
/// A window that is still hidden can report the scale of the display it was created on, although
/// it has been placed, and sized in pixels, for another one.
fn as_placed(current: WindowState, opening: &Opening) -> WindowState {
    WindowState {
        scale_factor: opening.display.scale,
        ..current
    }
}
fn read_state(path: &std::path::Path) -> Option<serde_json::Value> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .inspect_err(|e| log::warn!("Ignored invalid window state: {e}"))
            .ok(),
        Err(e) => {
            if e.kind() != std::io::ErrorKind::NotFound {
                log::warn!("Ignored unreadable window state: {e}");
            }
            None
        }
    }
}
/// Puts the hidden window where it was, or at its default place (WIN-05). Where a window opens is
/// never worth failing the start for, so problems are only logged.
pub fn open(window: &WebviewWindow, path: &std::path::Path) -> Option<Opening> {
    let value = read_state(path);
    let saved = value.as_ref().and_then(Saved::from_json);
    let display = |monitor: &tauri::Monitor| {
        let work = monitor.work_area();
        Display {
            work: crate::system::window_frame::geometry::PhysicalRect {
                left: work.position.x,
                top: work.position.y,
                right: work.position.x + work.size.width as i32,
                bottom: work.position.y + work.size.height as i32,
            },
            scale: monitor.scale_factor(),
        }
    };
    let displays: Vec<_> = window
        .available_monitors()
        .inspect_err(|e| log::warn!("Monitors: {e}"))
        .unwrap_or_default()
        .iter()
        .map(display)
        .collect();
    let primary = window.primary_monitor().ok().flatten();
    let primary = primary
        .as_ref()
        .map(display)
        .or(displays.first().copied())?;
    let opening = placement::opening(saved.as_ref(), &displays, primary);
    apply(window, opening, Stage::Hidden);
    if value.is_some_and(|value| value["maximized"].as_bool() == Some(true)) {
        // Know the normal geometry before maximizing: it cannot be read afterwards.
        if let Ok(current) = state(window) {
            capture_geometry(window, &as_placed(current, &opening));
        }
        if let Err(e) = window.maximize() {
            log::warn!("Maximize at start: {e}");
        }
    }
    Some(opening)
}
/// Call once the window is shown; see `placement::settle`.
pub fn settle(window: &WebviewWindow, opening: Opening) {
    apply(window, opening, Stage::Shown);
}
#[derive(Clone, Copy)]
enum Stage {
    Hidden,
    Shown,
}
/// Runs on the window thread and waits for it.
#[cfg(windows)]
fn apply(window: &WebviewWindow, opening: Opening, stage: Stage) {
    let (sender, receiver) = std::sync::mpsc::channel();
    let owned = window.clone();
    let result = window
        .run_on_main_thread(move || {
            let result = owned.hwnd().map_err(io_error).and_then(|hwnd| {
                let hwnd = windows::Win32::Foundation::HWND(hwnd.0);
                match stage {
                    Stage::Hidden => placement::place(hwnd, &opening),
                    Stage::Shown => placement::settle(hwnd, &opening),
                }
                .map_err(io_error)
            });
            let _ = sender.send(result);
        })
        .map_err(io_error)
        .and_then(|()| receiver.recv().map_err(io_error)?);
    if let Err(e) = result {
        log::warn!("Window placement: {e}");
    }
}
#[cfg(not(windows))]
fn apply(window: &WebviewWindow, opening: Opening, stage: Stage) {
    if matches!(stage, Stage::Hidden) {
        let rect = opening.rect(placement::Insets::default());
        let size = tauri::PhysicalSize::new(rect.right - rect.left, rect.bottom - rect.top);
        let _ = window.set_position(tauri::PhysicalPosition::new(rect.left, rect.top));
        let _ = window.set_size(size);
    }
}
fn lock(closing: &Mutex<Closing>) -> std::sync::MutexGuard<'_, Closing> {
    closing.lock().unwrap_or_else(|e| e.into_inner())
}
/// Launches from now on wait for this process to end, or for the closing to be called off.
#[cfg(windows)]
fn accept_launches(app: &AppHandle, accept: bool) {
    if let Some(instance) = app.try_state::<crate::system::instance::Instance>() {
        instance.accept(accept);
    }
}
#[cfg(not(windows))]
fn accept_launches(_app: &AppHandle, _accept: bool) {}
/// True for the first request. The process then ends in 3 s at the latest, whatever the page or the
/// cleanup is doing, unless the closing is called off before.
fn close(app: &AppHandle, phase: Phase) -> bool {
    let lifecycle = app.state::<Lifecycle>();
    let mut closing = lock(&lifecycle.closing);
    let Some(request) = closing.enter(phase) else {
        return false;
    };
    // Under the lock, as in stay_open: the last one to decide is the one that counts.
    accept_launches(app, false);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(DEADLINE);
        // Held until the end: an answer that comes now is too late.
        let lifecycle = app.state::<Lifecycle>();
        let closing = lock(&lifecycle.closing);
        if closing.ends(request) {
            std::process::exit(0);
        }
    });
    true
}
pub fn request_close(app: &AppHandle) {
    if !close(app, Phase::Asked) {
        return;
    }
    log::info!("Close requested; waiting for frontend save and app_quit");
    let _ = app.emit(event::APP_CLOSE_REQUESTED, ());
    let app = app.clone();
    std::thread::spawn(move || {
        save(&app);
        log::logger().flush();
    });
}
/// The page could not save everything, and says so in the window.
pub fn stay_open(app: &AppHandle) {
    {
        let lifecycle = app.state::<Lifecycle>();
        let mut closing = lock(&lifecycle.closing);
        if closing.phase == Phase::Ending {
            return;
        }
        if closing.call_off() {
            log::info!("Close request called off by the frontend");
            accept_launches(app, true);
        }
    }
    // The tray and the taskbar can close a window that nobody sees.
    if let Some(window) = app.get_webview_window("main")
        && !is_focused(&window).unwrap_or(false)
    {
        show_from(app, "tray");
    }
}
pub fn quit(app: &AppHandle) {
    log::info!("app_quit acknowledged; saving window and checkpointing library");
    close(app, Phase::Ending);
    app.state::<crate::AppState>().library.close();
    let app = app.clone();
    std::thread::spawn(move || {
        save(&app);
        app.state::<crate::AppState>().library.checkpoint();
        log::logger().flush();
        app.exit(0);
    });
}
pub fn show(app: &AppHandle) {
    show_from(app, "secondInstance");
}
/// A minimized window still counts as visible to Windows. The boss key hides it for good, but
/// whoever clicks the tray icon wants to see it.
fn hides(source: &str, visible: bool, minimized: bool) -> bool {
    visible && !(minimized && source == "tray")
}
fn closing(app: &AppHandle) -> bool {
    lock(&app.state::<Lifecycle>().closing).phase != Phase::Open
}
pub fn toggle(app: &AppHandle, source: &str) {
    if closing(app) {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(false);
        if hides(source, visible, window.is_minimized().unwrap_or(false)) {
            let start = std::time::Instant::now();
            match window.hide() {
                Ok(()) => {
                    log::info!(
                        "boss hidden source={source} elapsed_us={}",
                        start.elapsed().as_micros()
                    );
                    let _ = app.emit(event::BOSS_HIDDEN, serde_json::json!({"source":source}));
                    publish(&window);
                }
                Err(error) => log::warn!("boss hide: {error}"),
            }
        } else {
            show_from(app, source);
        }
    }
}
pub fn show_from(app: &AppHandle, source: &str) {
    if closing(app) {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let hidden = window.is_visible().map(|v| !v).unwrap_or(false);
        if let Err(e) = window
            .show()
            .and_then(|_| window.unminimize())
            .and_then(|_| window.set_focus())
        {
            log::warn!("window focus ({source}): {e}");
            return;
        }
        if hidden {
            let _ = app.emit(event::BOSS_SHOWN, serde_json::json!({"source":source}));
            log::info!("boss shown source={source}");
        }
        publish(&window);
    }
}
#[cfg(windows)]
pub fn configure_webview(window: &WebviewWindow) -> Result<(), AppError> {
    window.set_zoom(1.0).map_err(io_error)?;
    if !cfg!(debug_assertions) {
        window
            .with_webview(|view| {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
                use windows::core::Interface;
                let result = (|| -> windows::core::Result<()> {
                    unsafe {
                        let settings = view.controller().CoreWebView2()?.Settings()?;
                        settings
                            .cast::<ICoreWebView2Settings3>()?
                            .SetAreBrowserAcceleratorKeysEnabled(false)?;
                        Ok(())
                    }
                })();
                if let Err(e) = result {
                    log::error!("Cannot disable browser accelerators: {e}");
                    std::process::exit(2);
                }
            })
            .map_err(io_error)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_close_that_was_not_called_off_ends_the_process() {
        let mut closing = Closing::default();
        assert!(!closing.call_off());
        let first = closing.enter(Phase::Asked).unwrap();
        // Alt+F4 again: the page has been asked, and the deadline stays.
        assert_eq!(closing.enter(Phase::Asked), None);
        assert!(closing.ends(first), "a page that does not answer");
        assert!(closing.call_off());
        assert!(!closing.ends(first), "a note that could not be saved");
        // The next request has its own deadline; the one before does not cut it short.
        let second = closing.enter(Phase::Asked).unwrap();
        assert!(!closing.ends(first));
        assert!(closing.ends(second));
        // The answer app_quit is held to the same deadline, and is final.
        assert_eq!(closing.enter(Phase::Ending), None);
        assert!(!closing.call_off());
        assert_eq!(closing.enter(Phase::Asked), None);
        assert_eq!(closing.phase, Phase::Ending);
        assert!(closing.ends(second));
    }
    #[test]
    fn quitting_from_the_page_has_a_deadline_too() {
        let mut closing = Closing::default();
        let request = closing.enter(Phase::Ending).unwrap();
        assert!(closing.ends(request));
        assert!(!closing.call_off());
    }

    #[test]
    fn a_tray_click_brings_back_a_minimized_window() {
        // (visible, minimized) -> hides
        for (source, expected) in [
            ("tray", [false, false, true]),
            ("bossKey", [false, true, true]),
        ] {
            let states = [(false, false), (true, true), (true, false)];
            assert_eq!(
                states.map(|(visible, minimized)| hides(source, visible, minimized)),
                expected,
                "{source}"
            );
        }
    }
    #[test]
    fn unreadable_window_state_is_no_state() {
        let temp = tempfile::tempdir().unwrap();
        assert_eq!(read_state(&temp.path().join("missing.json")), None);
        // A directory cannot be read as a file: an error other than NotFound.
        assert_eq!(read_state(temp.path()), None);
        let path = temp.path().join("window-state.json");
        std::fs::write(&path, "{\"width\":").unwrap();
        assert_eq!(read_state(&path), None);
        std::fs::write(&path, "{\"width\":900}").unwrap();
        assert_eq!(read_state(&path).unwrap()["width"], 900);
    }
    #[test]
    fn a_maximized_start_saves_the_scale_of_the_chosen_display() {
        let display = |left, scale| Display {
            work: crate::system::window_frame::geometry::PhysicalRect {
                left,
                top: 0,
                right: left + 2560,
                bottom: 1392,
            },
            scale,
        };
        let displays = [display(0, 1.0), display(2560, 1.5)];
        let saved = Saved {
            x: 2700,
            y: 100,
            width: 1500,
            height: 900,
            scale: Some(1.5),
        };
        let opening = placement::opening(Some(&saved), &displays, displays[0]);
        // The hidden window still reports the primary display's scale.
        let stale = WindowState {
            maximized: false,
            minimized: false,
            fullscreen: false,
            focused: false,
            visible: false,
            scale_factor: 1.0,
        };
        let value = normal_geometry(
            tauri::PhysicalSize::new(1500, 900),
            tauri::PhysicalPosition::new(2700, 100),
            as_placed(stale, &opening).scale_factor,
            None,
        );
        assert_eq!(Saved::from_json(&value), Some(saved));
        // So the next start does not enlarge it by the difference of the two scales.
        let next = placement::opening(Saved::from_json(&value).as_ref(), &displays, displays[0]);
        assert_eq!(next.size, (1500, 900));
    }
    #[test]
    fn debounce_waits_for_quiet_and_never_loses_a_change() {
        let debounce = std::sync::Arc::new(Debounce::default());
        assert!(debounce.changed());
        // A drag: many changes, one thread.
        assert!(!debounce.changed());
        let waiter = debounce.clone();
        let started = std::time::Instant::now();
        let thread = std::thread::spawn(move || {
            waiter.settle(Duration::from_millis(100));
            started.elapsed()
        });
        std::thread::sleep(Duration::from_millis(40));
        assert!(!debounce.changed());
        assert!(thread.join().unwrap() >= Duration::from_millis(140));
        // The next change starts a new wait.
        assert!(debounce.changed());
    }
}

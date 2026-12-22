//! Where the main window opens: the saved place, or a default one, always inside a work area.
//! Physical pixels throughout. Only `place`, `settle` and `measure` talk to Windows.
use super::window_frame::geometry::PhysicalRect;
#[cfg(windows)]
use windows::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Gdi::ClientToScreen,
    UI::{
        HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi},
        WindowsAndMessaging::*,
    },
};

/// Logical client size of a first window, and the gap it leaves on a screen too small for it.
const DEFAULT_SIZE: (f64, f64) = (1280.0, 800.0);
const DEFAULT_GAP: f64 = 24.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Display {
    pub work: PhysicalRect,
    pub scale: f64,
}

/// window-state.json: client size and window position in physical pixels, and the scale they were
/// measured at (absent in files written before it was stored).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Saved {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub scale: Option<f64>,
}
impl Saved {
    /// None for anything a real window could not have written.
    pub fn from_json(value: &serde_json::Value) -> Option<Self> {
        let int = |key: &str| value[key].as_i64().and_then(|v| i32::try_from(v).ok());
        let saved = Self {
            x: int("x")?,
            y: int("y")?,
            width: int("width")?,
            height: int("height")?,
            scale: value["scaleFactor"]
                .as_f64()
                .filter(|s| (0.5..=10.0).contains(s)),
        };
        ((480..=16384).contains(&saved.width) && (400..=16384).contains(&saved.height))
            .then_some(saved)
    }
}

/// What the native frame adds around the client area. `hidden` is the invisible resize border:
/// Windows itself lets it hang over the left, right and bottom screen edges (a window snapped left
/// has x = -7).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Insets {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub hidden: i32,
}

/// The display and client size a window opens with. `position` is None to centre it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Opening {
    pub display: Display,
    pub size: (i32, i32),
    pub position: Option<(i32, i32)>,
}

/// Moves `rect` inside `area`, shrinking it only if it is larger. The top left corner wins, so the
/// title bar stays reachable even if Windows then enforces a larger minimum size.
fn fit(rect: PhysicalRect, area: PhysicalRect) -> PhysicalRect {
    let width = (rect.right - rect.left).min(area.right - area.left);
    let height = (rect.bottom - rect.top).min(area.bottom - area.top);
    let left = rect.left.clamp(area.left, area.right - width);
    let top = rect.top.clamp(area.top, area.bottom - height);
    PhysicalRect {
        left,
        top,
        right: left + width,
        bottom: top + height,
    }
}
fn overlap(a: PhysicalRect, b: PhysicalRect) -> i64 {
    let width = i64::from(a.right.min(b.right)) - i64::from(a.left.max(b.left));
    let height = i64::from(a.bottom.min(b.bottom)) - i64::from(a.top.max(b.top));
    width.max(0) * height.max(0)
}
fn scaled(value: f64, factor: f64) -> i32 {
    (value * factor).round() as i32
}

/// The display that shows most of the saved window; if none does, its monitor is gone and it is
/// centred on `primary` (WIN-05). The size keeps its apparent (logical) value on both paths.
pub fn opening(saved: Option<&Saved>, displays: &[Display], primary: Display) -> Opening {
    let Some(saved) = saved else {
        let gap = scaled(DEFAULT_GAP, primary.scale) * 2;
        let work = primary.work;
        return Opening {
            display: primary,
            size: (
                scaled(DEFAULT_SIZE.0, primary.scale).min(work.right - work.left - gap),
                scaled(DEFAULT_SIZE.1, primary.scale).min(work.bottom - work.top - gap),
            ),
            position: None,
        };
    };
    let rect = PhysicalRect {
        left: saved.x,
        top: saved.y,
        right: saved.x.saturating_add(saved.width),
        bottom: saved.y.saturating_add(saved.height),
    };
    let home = displays
        .iter()
        .copied()
        .max_by_key(|display| overlap(rect, display.work))
        .filter(|display| overlap(rect, display.work) > 0);
    let display = home.unwrap_or(primary);
    let factor = saved.scale.map_or(1.0, |scale| display.scale / scale);
    Opening {
        display,
        size: (
            scaled(saved.width.into(), factor),
            scaled(saved.height.into(), factor),
        ),
        position: home.map(|_| (saved.x, saved.y)),
    }
}

impl Opening {
    /// The outer window rectangle, for a window whose frame is `frame`.
    pub fn rect(&self, frame: Insets) -> PhysicalRect {
        let work = self.display.work;
        let width = self.size.0 + frame.left + frame.right;
        let height = self.size.1 + frame.top + frame.bottom;
        let (left, top) = self.position.unwrap_or((
            work.left + (work.right - work.left - width) / 2,
            work.top + (work.bottom - work.top - height) / 2,
        ));
        fit(
            PhysicalRect {
                left,
                top,
                right: left.saturating_add(width),
                bottom: top.saturating_add(height),
            },
            PhysicalRect {
                left: work.left - frame.hidden,
                top: work.top,
                right: work.right + frame.hidden,
                bottom: work.bottom + frame.hidden,
            },
        )
    }
}

#[cfg(windows)]
fn move_to(hwnd: HWND, rect: PhysicalRect) -> windows::core::Result<()> {
    unsafe {
        SetWindowPos(
            hwnd,
            None,
            rect.left,
            rect.top,
            rect.right - rect.left,
            rect.bottom - rect.top,
            SWP_NOZORDER | SWP_NOACTIVATE,
        )
    }
}
#[cfg(windows)]
fn outer(hwnd: HWND) -> windows::core::Result<PhysicalRect> {
    let mut rect = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut rect)? };
    Ok(PhysicalRect {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
    })
}
#[cfg(windows)]
fn measure(hwnd: HWND) -> windows::core::Result<Insets> {
    let outer = outer(hwnd)?;
    let (mut client, mut origin) = (RECT::default(), POINT::default());
    unsafe {
        GetClientRect(hwnd, &mut client)?;
        ClientToScreen(hwnd, &mut origin).ok()?;
        let dpi = GetDpiForWindow(hwnd);
        let border = GetSystemMetricsForDpi(SM_CXSIZEFRAME, dpi)
            + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
        let left = origin.x - outer.left;
        Ok(Insets {
            left,
            top: origin.y - outer.top,
            right: outer.right - origin.x - client.right,
            bottom: outer.bottom - origin.y - client.bottom,
            hidden: border.min(left).max(0),
        })
    }
}

/// Puts a hidden window at its opening place. Must run on the window thread: the DPI change of
/// moving to another display is then over before the final size is set, and cannot rescale it.
#[cfg(windows)]
pub fn place(hwnd: HWND, opening: &Opening) -> windows::core::Result<()> {
    move_to(hwnd, opening.rect(Insets::default()))?;
    move_to(hwnd, opening.rect(measure(hwnd)?))?;
    // Record this as the restored placement. A window maximized while hidden otherwise keeps the
    // one it was created with, and Restore goes there.
    let mut placement = WINDOWPLACEMENT {
        length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    unsafe {
        GetWindowPlacement(hwnd, &mut placement)?;
        placement.showCmd = SW_HIDE.0 as u32;
        SetWindowPlacement(hwnd, &placement)
    }
}

/// After showing: undo a DPI rescale that Windows delivered only now.
#[cfg(windows)]
pub fn settle(hwnd: HWND, opening: &Opening) -> windows::core::Result<()> {
    if unsafe { IsZoomed(hwnd).as_bool() || IsIconic(hwnd).as_bool() } {
        return Ok(());
    }
    let rect = opening.rect(measure(hwnd)?);
    if outer(hwnd)? != rect {
        move_to(hwnd, rect)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const fn rect(left: i32, top: i32, right: i32, bottom: i32) -> PhysicalRect {
        PhysicalRect {
            left,
            top,
            right,
            bottom,
        }
    }
    const fn display(work: PhysicalRect, scale: f64) -> Display {
        Display { work, scale }
    }
    const FULL_HD: Display = display(rect(0, 0, 1920, 1032), 1.0);
    const LAPTOP: Display = display(rect(0, 0, 1366, 728), 1.0);
    /// Tao's undecorated-shadow insets at 100% on Windows 11.
    const FRAME: Insets = Insets {
        left: 8,
        top: 1,
        right: 8,
        bottom: 8,
        hidden: 8,
    };
    fn saved(x: i32, y: i32, width: i32, height: i32, scale: f64) -> Saved {
        Saved {
            x,
            y,
            width,
            height,
            scale: Some(scale),
        }
    }
    fn opened(saved: Saved, displays: &[Display]) -> PhysicalRect {
        opening(Some(&saved), displays, displays[0]).rect(FRAME)
    }
    /// The painted window, without the invisible resize border.
    fn visible(r: PhysicalRect) -> PhysicalRect {
        rect(r.left + 8, r.top, r.right - 8, r.bottom - 8)
    }
    fn inside(r: PhysicalRect, work: PhysicalRect) -> bool {
        r.left >= work.left && r.top >= work.top && r.right <= work.right && r.bottom <= work.bottom
    }

    #[test]
    fn first_launch_fits_and_is_centred_on_every_common_screen() {
        for (width, height, scale) in [
            (1366, 768, 1.0),
            (1920, 1080, 1.0),
            (1920, 1080, 1.25),
            (1920, 1080, 1.5),
            (2560, 1440, 1.5),
            (2880, 1800, 2.0),
            (3840, 2160, 1.5),
            (3840, 2160, 3.0),
        ] {
            let taskbar = (48.0 * scale) as i32;
            let screen = display(rect(0, 0, width, height - taskbar), scale);
            let opening = opening(None, &[screen], screen);
            let window = visible(opening.rect(FRAME));
            assert!(inside(window, screen.work), "{width}x{height} at {scale}");
            assert!((window.left - (width - window.right)).abs() <= 1);
            let wanted = ((1280.0 * scale) as i32, (800.0 * scale) as i32);
            assert!(opening.size.0 <= wanted.0 && opening.size.1 <= wanted.1);
            if wanted.0 + 100 < width && wanted.1 + 100 + taskbar < height {
                assert_eq!(opening.size, wanted);
            }
        }
    }
    #[test]
    fn a_window_that_still_fits_returns_exactly() {
        let r = opened(saved(100, 60, 900, 500, 1.0), &[FULL_HD]);
        assert_eq!(r, rect(100, 60, 1016, 569));
    }
    #[test]
    fn snapped_windows_keep_their_edge() {
        // Win+Left and Win+Right: the invisible border hangs over the screen edges.
        for (x, width) in [(-7, 958), (953, 958), (-8, 960)] {
            let r = opened(saved(x, 0, width, 1031, 1.0), &[FULL_HD]);
            assert_eq!((r.left, r.top), (x, 0));
            assert_eq!(r.right - r.left, width + 16);
            assert_eq!(r.bottom, 1040);
        }
    }
    #[test]
    fn a_larger_screen_is_gone() {
        // From a 4K monitor to a 1366x768 laptop: wherever the window was, all of it is visible.
        for (x, y) in [(3000, 100), (100, 100), (-2000, -900), (1346, 708)] {
            let r = visible(opened(saved(x, y, 2400, 1400, 1.0), &[LAPTOP]));
            assert_eq!(r, LAPTOP.work, "{x},{y}");
        }
        let r = visible(opened(saved(1346, 708, 1200, 600, 1.0), &[LAPTOP]));
        assert!(inside(r, LAPTOP.work));
        assert_eq!(r.right - r.left, 1200);
    }
    #[test]
    fn the_display_showing_most_of_the_window_wins() {
        let left = display(rect(-2560, -200, 0, 1192), 1.5);
        let displays = [FULL_HD, left];
        // The corner is on the left display, most of the window on the primary one.
        let r = opened(saved(-100, 100, 1000, 700, 1.0), &displays);
        assert!(inside(visible(r), FULL_HD.work));
        let r = opened(saved(-2000, -100, 1000, 700, 1.5), &displays);
        assert_eq!((r.left, r.top, r.right - r.left), (-2000, -100, 1016));
    }
    #[test]
    fn a_missing_monitor_centres_on_the_primary_one() {
        let r = opened(saved(4000, 100, 1000, 700, 1.0), &[FULL_HD]);
        assert_eq!((r.left, r.top), ((1920 - 1016) / 2, (1032 - 709) / 2));
    }
    #[test]
    fn the_apparent_size_survives_a_scale_change() {
        // 150% monitor unplugged, or its scale changed to 100%, between two runs.
        let r = opened(saved(4000, 100, 1500, 900, 1.5), &[FULL_HD]);
        assert_eq!((r.right - r.left - 16, r.bottom - r.top - 9), (1000, 600));
        let r = opened(saved(0, 0, 1500, 900, 1.5), &[FULL_HD]);
        assert_eq!((r.right - r.left - 16, r.bottom - r.top - 9), (1000, 600));
        // Older files have no scale: the size is taken as it is.
        let old = Saved {
            scale: None,
            ..saved(0, 0, 1500, 900, 1.0)
        };
        assert_eq!(opened(old, &[FULL_HD]).right, 1516);
    }
    #[test]
    fn a_work_area_smaller_than_the_minimum_size_keeps_the_title_bar() {
        let tiny = display(rect(0, 40, 700, 390), 1.0);
        for start in [None, Some(saved(300, 300, 900, 800, 1.0))] {
            let r = opening(start.as_ref(), &[tiny], tiny).rect(FRAME);
            assert!(r.top >= 40 && r.left >= -8);
        }
    }
    #[test]
    fn unusable_state_is_ignored() {
        let good = json!({"x":-7,"y":0,"width":958,"height":1031,"scaleFactor":1.25,"maximized":false});
        assert_eq!(
            Saved::from_json(&good),
            Some(saved(-7, 0, 958, 1031, 1.25))
        );
        for (key, value) in [
            ("x", json!(null)),
            ("y", json!("0")),
            ("width", json!(100)),
            ("height", json!(-5)),
            ("width", json!(1_000_000_000_000_i64)),
        ] {
            let mut bad = good.clone();
            bad[key] = value;
            assert_eq!(Saved::from_json(&bad), None, "{key}");
        }
        for scale in [json!(0), json!(-1), json!(1e9), json!("1")] {
            let mut odd = good.clone();
            odd["scaleFactor"] = scale;
            assert_eq!(Saved::from_json(&odd).unwrap().scale, None);
        }
        assert_eq!(Saved::from_json(&json!([])), None);
        // The far corner of the coordinate range must not overflow.
        let far = saved(i32::MAX - 1, i32::MIN + 1, 1000, 700, 1.0);
        assert!(inside(visible(opened(far, &[FULL_HD])), FULL_HD.work));
    }

    /// The whole sequence on a real HWND: placed while hidden, shown maximized, restored.
    #[cfg(windows)]
    #[test]
    fn restore_after_a_maximized_launch_returns_to_the_saved_place() {
        use windows::{Win32::Graphics::Gdi::*, core::w};
        unsafe {
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW,
                w!("STATIC"),
                w!("EReader placement"),
                WS_OVERLAPPEDWINDOW,
                0,
                0,
                640,
                480,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let result = std::panic::catch_unwind(|| {
                let mut info = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };
                let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY);
                assert!(GetMonitorInfoW(monitor, &mut info).as_bool());
                let work = info.rcWork;
                let screen = display(
                    rect(work.left, work.top, work.right, work.bottom),
                    f64::from(GetDpiForWindow(hwnd)) / 96.0,
                );
                let start = saved(work.left + 30, work.top + 40, 520, 410, screen.scale);
                let opening = opening(Some(&start), &[screen], screen);
                place(hwnd, &opening).unwrap();
                let placed = outer(hwnd).unwrap();
                assert_eq!((placed.left, placed.top), (start.x, start.y));
                let mut client = RECT::default();
                GetClientRect(hwnd, &mut client).unwrap();
                assert_eq!((client.right, client.bottom), (520, 410));
                assert!(!IsWindowVisible(hwnd).as_bool());
                // As Tao maximizes a hidden window: the style first, ShowWindow later.
                let style = GetWindowLongPtrW(hwnd, GWL_STYLE) | WS_MAXIMIZE.0 as isize;
                SetWindowLongPtrW(hwnd, GWL_STYLE, style);
                let _ = ShowWindow(hwnd, SW_MAXIMIZE);
                settle(hwnd, &opening).unwrap();
                assert!(IsZoomed(hwnd).as_bool());
                let _ = ShowWindow(hwnd, SW_RESTORE);
                assert_eq!(outer(hwnd).unwrap(), placed);
                // A late DPI change resized it: settle puts it back.
                move_to(hwnd, rect(0, 0, 900, 700)).unwrap();
                settle(hwnd, &opening).unwrap();
                assert_eq!(outer(hwnd).unwrap(), placed);
            });
            DestroyWindow(hwnd).unwrap();
            if let Err(panic) = result {
                std::panic::resume_unwind(panic);
            }
        }
    }
}

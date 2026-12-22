use crate::{contract::event, system::window};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    AppHandle, Emitter,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

/// Windows reports a double click as down, up, double click, up. The first up already toggled the
/// window, so the second one must not undo it.
#[derive(Default)]
struct Clicks {
    second: AtomicBool,
}
impl Clicks {
    /// True when `event` completes a click that toggles the window.
    fn toggles(&self, event: &TrayIconEvent) -> bool {
        match event {
            TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => {
                self.second.store(true, Ordering::Relaxed);
                false
            }
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state,
                ..
            } => {
                let second = self.second.swap(false, Ordering::Relaxed);
                *button_state == MouseButtonState::Up && !second
            }
            _ => false,
        }
    }
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(app, "toggle", "Show or hide Folio", true, None::<&str>)?;
    let library = MenuItem::with_id(app, "library", "Library", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Folio", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&toggle, &library, &settings, &separator, &quit])?;
    let clicks = Clicks::default();
    let icon = tauri::image::Image::from_bytes(include_bytes!("../../icons/32x32.png"))?;
    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().unwrap_or(icon))
        .tooltip("Folio")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(move |tray, event| {
            if clicks.toggles(&event) {
                window::toggle(tray.app_handle(), "tray");
            }
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "toggle" => window::toggle(app, "tray"),
            "library" | "settings" => {
                window::show_from(app, "tray");
                let _ = app.emit(
                    if event.id.as_ref() == "library" {
                        event::TRAY_OPEN_LIBRARY
                    } else {
                        event::TRAY_OPEN_SETTINGS
                    },
                    (),
                );
            }
            "quit" => window::request_close(app),
            _ => (),
        })
        .build(app)?;
    log::info!("Tray installed (main, Folio)");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::{PhysicalPosition, Rect, tray::TrayIconId};

    fn click(button: MouseButton, button_state: MouseButtonState) -> TrayIconEvent {
        TrayIconEvent::Click {
            id: TrayIconId::new("main"),
            position: PhysicalPosition::default(),
            rect: Rect::default(),
            button,
            button_state,
        }
    }
    fn double(button: MouseButton) -> TrayIconEvent {
        TrayIconEvent::DoubleClick {
            id: TrayIconId::new("main"),
            position: PhysicalPosition::default(),
            rect: Rect::default(),
            button,
        }
    }
    #[test]
    fn a_double_click_toggles_once_and_separate_clicks_each_toggle() {
        use MouseButton::{Left, Right};
        use MouseButtonState::{Down, Up};
        let clicks = Clicks::default();
        let count = |events: &[TrayIconEvent]| events.iter().filter(|e| clicks.toggles(e)).count();
        let single = [click(Left, Down), click(Left, Up)];
        let twice = [
            click(Left, Down),
            click(Left, Up),
            double(Left),
            click(Left, Up),
        ];
        assert_eq!(count(&single), 1);
        assert_eq!(count(&twice), 1);
        assert_eq!(count(&single), 1);
        // The second release can land outside the icon and never arrive.
        assert_eq!(count(&twice[..3]), 1);
        assert_eq!(count(&single), 1);
        assert_eq!(
            count(&[
                click(Right, Down),
                click(Right, Up),
                double(Right),
                click(Right, Up)
            ]),
            0
        );
        assert_eq!(count(&single), 1);
    }
}

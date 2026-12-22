//! The colour of everything native that can show around or before the page: the margins of the
//! frame, the client area the webview has not covered yet, and the webview before it paints.
use crate::contract::AppError;
use std::sync::atomic::{AtomicU32, Ordering};

/// 0xRRGGBB.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rgb(u32);

/// The dark shell (--surface-0 in tokens.css): the library, and every start.
pub const SHELL: Rgb = Rgb(0x0011_1214);

impl Rgb {
    /// Exactly `#RRGGBB`, in either case.
    pub fn parse(color: &str) -> Result<Self, AppError> {
        color
            .strip_prefix('#')
            // from_str_radix alone would also take a sign.
            .filter(|hex| hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
            .and_then(|hex| u32::from_str_radix(hex, 16).ok())
            .map(Self)
            .ok_or_else(|| crate::db::invalid("color", "Expected #RRGGBB"))
    }
    /// COLORREF is 0x00BBGGRR.
    #[cfg(windows)]
    pub fn colorref(self) -> windows::Win32::Foundation::COLORREF {
        windows::Win32::Foundation::COLORREF(self.0.swap_bytes() >> 8)
    }
}
impl From<Rgb> for tauri::window::Color {
    fn from(Rgb(rgb): Rgb) -> Self {
        let [_, r, g, b] = rgb.to_be_bytes();
        Self(r, g, b, 255)
    }
}

/// What the painters use. Only set_background changes it.
pub struct Background(AtomicU32);
impl Default for Background {
    fn default() -> Self {
        Self(AtomicU32::new(SHELL.0))
    }
}
impl Background {
    pub fn get(&self) -> Rgb {
        Rgb(self.0.load(Ordering::Acquire))
    }
    /// False: it was this colour already.
    pub fn replace(&self, color: Rgb) -> bool {
        self.0.swap(color.0, Ordering::AcqRel) != color.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::ErrorCode;

    #[test]
    fn only_six_hex_digits_are_a_colour() {
        assert_eq!(Rgb::parse("#111214").unwrap(), SHELL);
        assert_eq!(Rgb::parse("#fBf0D9").unwrap(), Rgb(0x00fb_f0d9));
        for bad in [
            "",
            "#",
            "111214",
            "#11121",
            "#1112145",
            "#111214ff",
            "#abc",
            "#+11214",
            "#-11214",
            "#11121g",
            " #111214",
            "#111214 ",
            "#1112é",
            "red",
            "rgb(1 2 3)",
        ] {
            let error = Rgb::parse(bad).unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidArgument, "{bad:?}");
            assert_eq!(error.details.unwrap()["field"], "color", "{bad:?}");
        }
    }
    #[test]
    fn channels_keep_their_places() {
        let color = Rgb::parse("#010203").unwrap();
        assert_eq!(
            tauri::window::Color::from(color),
            tauri::window::Color(1, 2, 3, 255)
        );
        #[cfg(windows)]
        assert_eq!(color.colorref().0, 0x0003_0201);
    }
    #[test]
    fn starts_as_the_shell_and_reports_only_changes() {
        let background = Background::default();
        assert_eq!(background.get(), SHELL);
        assert!(!background.replace(SHELL));
        let light = Rgb::parse("#FCFCFC").unwrap();
        assert!(background.replace(light));
        assert!(!background.replace(light));
        assert_eq!(background.get(), light);
        assert!(background.replace(SHELL));
    }
}

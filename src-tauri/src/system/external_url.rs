//! Links in books open in the user's own browser or mail client. Book content is untrusted, so
//! only a normalized http(s)/mailto URL ever reaches the shell. Folio itself does no networking.
use crate::{
    contract::{AppError, ErrorCode},
    db::invalid,
};
use std::fmt::Write;

const MAX_CHARS: usize = 2048;

/// The normalized, pure-ASCII form of an acceptable external URL.
pub fn validate(input: &str) -> Result<String, AppError> {
    let reject = |reason: &str| invalid("url", reason);
    if input.chars().count() > MAX_CHARS {
        return Err(reject("Expected at most 2048 characters"));
    }
    // The URL parser drops tabs, newlines and outer spaces and turns backslashes into slashes.
    // Refuse them, so that what was checked is what was written.
    if input.trim() != input || input.chars().any(|c| c.is_control() || c == '\\') {
        return Err(reject(
            "Control characters, backslashes and outer whitespace are not allowed",
        ));
    }
    let url = tauri::Url::parse(input).map_err(|_| reject("Expected an absolute URL"))?;
    match url.scheme() {
        scheme @ ("http" | "https") => {
            let authority = input[scheme.len()..]
                .strip_prefix("://")
                .and_then(|rest| rest.split(['/', '?', '#']).next())
                .unwrap_or_default();
            if authority.is_empty() {
                return Err(reject("Expected scheme://host"));
            }
            if authority.contains('@') {
                return Err(reject("User names and passwords are not allowed"));
            }
        }
        "mailto" => {
            if !url.cannot_be_a_base() || !url.path().contains('@') {
                return Err(reject("Expected a mail address"));
            }
            if url.query_pairs().any(|(key, _)| {
                ["attach", "attachment"]
                    .iter()
                    .any(|name| key.eq_ignore_ascii_case(name))
            }) {
                return Err(reject("Mail attachments are not allowed"));
            }
        }
        _ => return Err(reject("Only http, https and mailto are allowed")),
    }
    // The parser leaves these alone in mailto paths and queries. A quote or space could end the
    // argument on the command line of the registered program.
    let mut normalized = String::with_capacity(url.as_str().len());
    for c in url.as_str().chars() {
        if matches!(c, ' ' | '"' | '<' | '>' | '^' | '`' | '{' | '|' | '}') {
            let _ = write!(normalized, "%{:02X}", c as u32);
        } else {
            normalized.push(c);
        }
    }
    if normalized.len() > MAX_CHARS {
        return Err(reject(
            "Expected at most 2048 characters after normalization",
        ));
    }
    Ok(normalized)
}

/// Blocks while the shell starts the handler, so call it off the window thread.
pub fn open(input: &str) -> Result<(), AppError> {
    let url = validate(input)?;
    launch(&url).map_err(|message| {
        AppError::new(ErrorCode::Internal, message)
            .with_details(serde_json::json!({"context":"open_external_url"}))
    })
}

#[cfg(windows)]
fn launch(url: &str) -> Result<(), String> {
    use windows::{
        Win32::{
            System::Com::{
                COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize,
            },
            UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        },
        core::{PCWSTR, w},
    };
    let wide: Vec<u16> = url.encode_utf16().chain(Some(0)).collect();
    // Shell handlers may be COM objects. A failure means this thread already has another
    // apartment, which is usable but not ours to uninitialize.
    let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
    let code = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(wide.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    }
    .0 as isize;
    if com.is_ok() {
        unsafe { CoUninitialize() };
    }
    // Success is any value above 32; the rest are SE_ERR_* codes.
    if code > 32 {
        Ok(())
    } else {
        Err(format!("ShellExecute failed with code {code}"))
    }
}
#[cfg(not(windows))]
fn launch(_url: &str) -> Result<(), String> {
    Err("Opening links requires Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_and_normalizes_web_and_mail_links() {
        for (input, expected) in [
            ("https://example.com", "https://example.com/"),
            ("HTTP://Example.COM/a?b=c#d", "http://example.com/a?b=c#d"),
            (
                "https://example.com/a b?q=x y",
                "https://example.com/a%20b?q=x%20y",
            ),
            (
                "https://zh.wikipedia.org/wiki/三体",
                "https://zh.wikipedia.org/wiki/%E4%B8%89%E4%BD%93",
            ),
            ("https://bücher.example/", "https://xn--bcher-kva.example/"),
            // An @ after the host is ordinary data.
            (
                "https://example.com/@user?m=a@b",
                "https://example.com/@user?m=a@b",
            ),
            ("http://127.0.0.1:8080/", "http://127.0.0.1:8080/"),
            (
                "mailto:me@example.com?subject=Hi there",
                "mailto:me@example.com?subject=Hi%20there",
            ),
            (
                "mailto:me@example.com\" /x \"",
                "mailto:me@example.com%22%20/x%20%22",
            ),
        ] {
            assert_eq!(validate(input).unwrap(), expected, "{input}");
        }
    }

    #[test]
    fn rejects_other_schemes_disguises_and_oversize() {
        for input in [
            "",
            "example.com",
            "//example.com",
            "/etc/passwd",
            "C:\\Windows\\System32\\calc.exe",
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "data:text/html,x",
            "ms-settings:about",
            "search-ms:query=x",
            "https:example.com",
            "https:/example.com",
            "https:///example.com",
            "https://",
            "https://user@example.com",
            "https://user:pw@example.com",
            "https://example.com@evil.test/",
            "https://@evil.test/",
            "https://example.com\\@evil.test/",
            " https://example.com",
            "https://example.com\u{3000}",
            "https://exam\tple.com",
            "https://example.com/\r\nx",
            "https://example.com/\0",
            "https://example.com/\u{85}",
            "mailto:",
            "mailto:nobody",
            "mailto:/a@b",
            "mailto:?subject=x",
            "mailto:a@b?attach=C:/secret.txt",
            "mailto:a@b?subject=x&Attachment=y",
        ] {
            let error = validate(input).expect_err(input);
            assert_eq!(error.code, ErrorCode::InvalidArgument, "{input}");
            assert_eq!(error.details.unwrap()["field"], "url");
        }
        let prefix = "https://example.com/";
        let exact = format!("{prefix}{}", "a".repeat(MAX_CHARS - prefix.len()));
        assert_eq!(validate(&exact).unwrap(), exact);
        assert!(validate(&format!("{exact}a")).is_err());
        // Short as written, but too long once percent-encoded.
        assert!(validate(&format!("{prefix}{}", "三".repeat(300))).is_err());
    }
}

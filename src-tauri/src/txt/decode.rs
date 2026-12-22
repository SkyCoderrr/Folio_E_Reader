use crate::contract::{AppError, ErrorCode, TxtEncoding};
use encoding_rs::*;
pub fn encoding(e: TxtEncoding) -> &'static Encoding {
    match e {
        TxtEncoding::Utf16Le => UTF_16LE,
        TxtEncoding::Utf16Be => UTF_16BE,
        TxtEncoding::Gb18030 => GB18030,
        TxtEncoding::Big5 => BIG5,
        TxtEncoding::ShiftJis => SHIFT_JIS,
        TxtEncoding::EucKr => EUC_KR,
        TxtEncoding::Windows1252 => WINDOWS_1252,
        TxtEncoding::EucJp => EUC_JP,
        TxtEncoding::Windows1251 => WINDOWS_1251,
        TxtEncoding::Koi8R => KOI8_R,
        TxtEncoding::Windows1250 => WINDOWS_1250,
        TxtEncoding::Auto | TxtEncoding::Utf8 => UTF_8,
    }
}
fn label(e: &'static Encoding) -> TxtEncoding {
    if e == UTF_8 {
        TxtEncoding::Utf8
    } else if e == GBK || e == GB18030 {
        TxtEncoding::Gb18030
    } else if e == BIG5 {
        TxtEncoding::Big5
    } else if e == SHIFT_JIS {
        TxtEncoding::ShiftJis
    } else if e == EUC_KR {
        TxtEncoding::EucKr
    } else if e == EUC_JP {
        TxtEncoding::EucJp
    } else if e == WINDOWS_1251 {
        TxtEncoding::Windows1251
    } else if e == KOI8_R || e == KOI8_U {
        // The two differ only in Ukrainian letters and box drawing.
        TxtEncoding::Koi8R
    } else if e == WINDOWS_1250 || e == ISO_8859_2 {
        // Not the same table, but most Central European letters agree.
        TxtEncoding::Windows1250
    } else {
        TxtEncoding::Windows1252
    }
}
/// UTF-8 text with a few damaged bytes (a bad download, a cut-off end) is still UTF-8. Text in a
/// legacy encoding hardly ever forms several valid multibyte characters per invalid sequence.
fn mostly_utf8(bytes: &[u8]) -> bool {
    let (mut wide, mut bad, mut last) = (0usize, 0usize, 0);
    let mut rest = bytes;
    loop {
        let (valid, error) = match std::str::from_utf8(rest) {
            Ok(text) => (text, None),
            Err(e) => (
                // Validated just now, so this cannot fail.
                std::str::from_utf8(&rest[..e.valid_up_to()]).unwrap_or_default(),
                Some(e),
            ),
        };
        wide += valid.chars().filter(|c| !c.is_ascii()).count();
        let Some(e) = error else { break };
        bad += 1;
        let Some(len) = e.error_len() else {
            last = 1; // only the end is missing
            break;
        };
        rest = &rest[e.valid_up_to() + len..];
        if bad > 1000 && bad * 4 > wide {
            return false; // no need to read a large legacy file to its end
        }
    }
    bad == 0 || (bad == last && wide > 0) || bad * 4 <= wide
}
/// UTF-16 without a byte order mark: the byte order that gives readable text, if one does.
/// `any_script` adds the scripts that other encodings can look like when read as UTF-16.
fn bare_utf16(bytes: &[u8], any_script: bool) -> Option<TxtEncoding> {
    let sample = &bytes[..bytes.len().min(SAMPLE)];
    let pairs = sample.as_chunks::<2>().0;
    let readable = |unit: fn([u8; 2]) -> u16| {
        let good = pairs
            .iter()
            .filter(|p| {
                matches!(unit(**p), 0x09 | 0x0a | 0x0d | 0x20..=0x7e | 0xa0..=0x24f | 0x370..=0x52f
                    | 0x2010..=0x203b | 0x3000..=0x30ff | 0x4e00..=0x9fff | 0xff00..=0xffef)
                    || any_script
                        && matches!(unit(**p), 0x530..=0x10ff | 0x1e00..=0x1fff | 0xac00..=0xd7a3)
            })
            .count();
        // UTF-8 Chinese read as UTF-16 is full of Hangul.
        good * 10 >= pairs.len() * 9 && pairs.iter().any(|p| matches!(unit(*p), 0x0a | 0x0d | 0x20))
    };
    match (readable(u16::from_le_bytes), readable(u16::from_be_bytes)) {
        (true, false) => Some(TxtEncoding::Utf16Le),
        (false, true) => Some(TxtEncoding::Utf16Be),
        _ => None,
    }
}
const SAMPLE: usize = 8192;
/// What Auto uses. None: this is not text. Only a file with NULs can give None.
pub fn detect(bytes: &[u8]) -> Option<TxtEncoding> {
    if let Some((e, _)) = Encoding::for_bom(bytes) {
        return Some(if e == UTF_8 {
            TxtEncoding::Utf8
        } else if e == UTF_16LE {
            TxtEncoding::Utf16Le
        } else {
            TxtEncoding::Utf16Be
        });
    }
    if bytes.contains(&0) {
        let pairs = bytes[..bytes.len().min(SAMPLE)].as_chunks::<2>().0;
        let zero_in = |high: usize| {
            pairs.len() > 1
                && pairs
                    .iter()
                    .filter(|p| p[high] == 0 && p[1 - high] != 0)
                    .count()
                    * 2
                    > pairs.len()
        };
        if zero_in(1) {
            return Some(TxtEncoding::Utf16Le);
        }
        if zero_in(0) {
            return Some(TxtEncoding::Utf16Be);
        }
        // A readable book can hold a stray NUL, or a block of them after an unfinished download.
        let text = bytes.trim_ascii_end();
        let end = text.iter().rposition(|b| *b != 0).map_or(0, |i| i + 1);
        let zeros = text[..end].iter().filter(|b| **b == 0).count();
        if end == 0 || zeros * 1000 > end {
            // Korean, Thai or Arabic UTF-16 has NULs in its spaces and line ends only. The bytes of
            // Thai are all in the ASCII range.
            return bare_utf16(bytes, bytes.is_ascii() || !mostly_utf8(bytes));
        }
        if zeros > 0
            && !mostly_utf8(&text[..end])
            && let Some(e) = bare_utf16(bytes, false)
        {
            return Some(e);
        }
    }
    if mostly_utf8(bytes) {
        return Some(TxtEncoding::Utf8);
    }
    let mut d = chardetng::EncodingDetector::new();
    // Bound statistical work on large books. Skip an ASCII-only preamble,
    // and keep the detector's stream open when the sample ends mid-file.
    let start = bytes.iter().position(|b| !b.is_ascii()).unwrap_or(0);
    let end = (start + 64 * 1024).min(bytes.len());
    d.feed(&bytes[start..end], end == bytes.len());
    Some(label(d.guess(None, true)))
}
pub fn decode(
    bytes: &[u8],
    forced: TxtEncoding,
    id: &str,
) -> Result<(String, TxtEncoding), AppError> {
    let selected = if forced != TxtEncoding::Auto {
        forced
    } else {
        detect(bytes).ok_or_else(|| {
            AppError::new(ErrorCode::TxtDecodeFailed, "Binary TXT content")
                .with_details(serde_json::json!({"bookId": id}))
        })?
    };
    let e = encoding(selected);
    let skip = Encoding::for_bom(bytes)
        .filter(|(b, _)| *b == e)
        .map_or(0, |(_, n)| n);
    // Replace malformed/truncated sequences, never silently discard them.
    let (text, _) = e.decode_without_bom_handling(&bytes[skip..]);
    // A NUL cannot be shown. A space keeps every offset.
    let text = if text.contains('\0') {
        text.replace('\0', " ")
    } else {
        text.into_owned()
    };
    Ok((text, selected))
}

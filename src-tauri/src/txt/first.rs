//! How version 1 of the generator split a text and made paragraphs. Kept as it was: places saved
//! in its pages can only be read by making those pages again.
use super::{
    paragraphs::source_lines,
    split::{Section, regex},
};
use crate::contract::{AppError, TxtParagraphMode};

fn cjk(c: char) -> bool {
    matches!(c as u32, 0x2e80..=0x9fff | 0xf900..=0xfaff | 0x20000..=0x323af)
}
pub(super) fn paragraphs(text: &str, mode: TxtParagraphMode) -> Vec<String> {
    let lines: Vec<&str> = source_lines(text)
        .map(|(_, s, _)| s.trim_matches([' ', '\u{3000}', '\t']))
        .collect();
    let widths: Vec<usize> = lines
        .iter()
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().count())
        .collect();
    let mut sorted = widths.clone();
    sorted.sort_unstable();
    let typical = sorted.get(sorted.len() / 2).copied().unwrap_or(0);
    let tolerance = (typical / 5).max(4);
    let wrapped = lines
        .iter()
        .filter(|s| {
            let width = s.chars().count();
            width >= 20
                && width.abs_diff(typical) <= tolerance
                && !s.ends_with(['.', '!', '?', '。', '！', '？', '：', '”', '"'])
        })
        .count();
    let join = mode == TxtParagraphMode::Blank
        || (mode == TxtParagraphMode::Auto && wrapped >= 2 && wrapped * 2 > widths.len());
    let mut out = Vec::new();
    let mut current = String::new();
    for line in lines {
        if line.is_empty() || !join {
            out.push(std::mem::take(&mut current));
        } else if !current.is_empty() && !current.ends_with(cjk) && !line.starts_with(cjk) {
            current.push(' ');
        }
        current.push_str(line);
    }
    out.push(current);
    out
}
pub(super) fn split(
    text: &str,
    pattern: &str,
    max: u32,
    chunk: u32,
) -> Result<Vec<Section>, AppError> {
    let rx = regex(pattern, max)?;
    let mut starts = Vec::new();
    for (offset, line, next) in source_lines(text) {
        let trimmed = line.trim();
        // A line on which the pattern fails was an error then, so there are no such pages.
        if !trimmed.is_empty()
            && trimmed.chars().take(max as usize + 1).count() <= max as usize
            && rx.is_match(trimmed).unwrap_or(false)
        {
            starts.push((offset, next, trimmed.to_owned()));
        }
    }
    if starts.len() >= 2 {
        if text[..starts[0].0].trim().is_empty() {
            starts[0].0 = 0;
        } else {
            starts.insert(0, (0, 0, "Preface".to_owned()));
        }
    } else {
        starts = vec![(0, 0, "Part 1".to_owned())];
        let target = chunk.max(1);
        let mut count = 0;
        for (byte, c) in text.char_indices() {
            let blank = ["\n\n", "\r\n\r\n", "\r\r"]
                .iter()
                .any(|end| text[byte..].starts_with(end));
            if count >= target && (blank || count >= target.saturating_mul(2)) {
                starts.push((byte, byte, format!("Part {}", starts.len() + 1)));
                count = 0;
            }
            count += c.len_utf16() as u32;
        }
    }
    let ends: Vec<usize> = starts
        .iter()
        .skip(1)
        .map(|s| s.0)
        .chain([text.len()])
        .collect();
    let mut start_char = 0;
    Ok(starts
        .into_iter()
        .zip(ends)
        .map(|((start, heading_end, title), end)| {
            let chars = text[start..end].encode_utf16().count() as u64;
            start_char += chars;
            Section {
                title,
                start,
                end,
                start_char: start_char - chars,
                chars,
                heading_end,
                continued: false,
                entries: Vec::new(),
            }
        })
        .collect())
}

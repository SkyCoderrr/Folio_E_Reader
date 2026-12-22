use super::paragraphs::{paragraph_offsets, source_lines};
use crate::{contract::*, db::invalid};
use fancy_regex::Regex;
pub struct Section {
    pub title: String,
    pub start: usize,
    pub end: usize,
    pub start_char: u64,
    pub chars: u64,
    pub heading_end: usize,
    /// A further piece of the chapter before it, which was too long for one document.
    pub continued: bool,
}
pub fn regex(pattern: &str, max: u32) -> Result<Regex, AppError> {
    if !(4..=100).contains(&max) {
        return Err(invalid("headingMaxChars", "Expected 4..100"));
    }
    if pattern.is_empty() || pattern.chars().count() > 1000 {
        return Err(rx_error("Regex must have 1..1000 characters"));
    }
    Regex::new(&format!("(?m:{pattern})")).map_err(|e| rx_error(&e.to_string()))
}
fn rx_error(message: &str) -> AppError {
    AppError::new(ErrorCode::TxtRegexInvalid, message)
        .with_details(serde_json::json!({"message":message,"position":null}))
}
struct Heading {
    start: usize,
    /// Where the text under the heading begins.
    body: usize,
    title: String,
}
/// Titles compare without spacing and punctuation, or the dots and page number of a contents list.
fn key(title: &str) -> String {
    let title = ["..", "……", "··"]
        .iter()
        .filter_map(|leader| title.find(leader))
        .min()
        .map_or(title, |i| &title[..i]);
    let mut key = String::new();
    let mark = |c: char| {
        c.is_whitespace() || matches!(c, '.' | ':' | '：' | '、' | '-' | '—' | ']' | '】')
    };
    for word in title.split(mark).filter(|w| !w.is_empty()) {
        let ascii = |c: Option<char>| c.is_some_and(|c| c.is_ascii());
        if ascii(key.chars().last()) && ascii(word.chars().next()) {
            key.push(' ');
        }
        key.push_str(word);
    }
    key
}
/// Whether two titles name one chapter: equal, or one adds a name to the same number.
fn same(a: &str, b: &str) -> bool {
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    let word = |c: char| c.is_ascii_alphanumeric();
    long.strip_prefix(short)
        .is_some_and(|rest| !short.is_empty() && !(short.ends_with(word) && rest.starts_with(word)))
}
/// Drops the entries of a contents list, which look like headings with next to no text under
/// them, and joins a heading that is printed twice.
fn tidy(text: &str, mut headings: Vec<Heading>) -> Vec<Heading> {
    let keys: Vec<String> = headings.iter().map(|h| key(&h.title)).collect();
    let under = |i: usize| {
        let end = headings.get(i + 1).map_or(text.len(), |next| next.start);
        source_lines(&text[headings[i].body..end]).filter(|(_, line, _)| !line.trim().is_empty())
    };
    let mut keep = vec![true; headings.len()];
    let mut i = 0;
    while i < headings.len() {
        // A list ends where text starts, or where a chapter of it comes back. A volume name or
        // an entry too long for a heading may stand between two entries.
        let mut end = i + 1;
        while end < headings.len()
            && under(end - 1).take(4).count() < 4
            && !keys[i..end].iter().any(|k| same(k, &keys[end]))
        {
            end += 1;
        }
        // Chapters come back in the order of the list, so each search starts at the last hit.
        let later = &keys[end..];
        let mut hit = 0;
        let back = keys[i..end]
            .iter()
            .filter(|title| {
                let found = later[hit..]
                    .iter()
                    .position(|k| same(k, title))
                    .map(|p| p + hit)
                    .or_else(|| later[..hit].iter().position(|k| same(k, title)));
                hit = found.map_or(hit, |p| p + 1);
                found.is_some()
            })
            .count();
        if end >= i + 3 && back * 2 > end - i {
            keep[i..end].fill(false);
        }
        i = end;
    }
    let empty = |i: usize| i + 1 < headings.len() && under(i).next().is_none();
    let twice: Vec<bool> = (0..headings.len())
        .map(|i| keep[i] && empty(i) && keep[i + 1] && same(&keys[i], &keys[i + 1]))
        .collect();
    for i in (0..headings.len()).rev() {
        if twice[i] {
            let next = &mut headings[i + 1];
            let (body, longer) = (next.body, std::mem::take(&mut next.title));
            keep[i + 1] = false;
            headings[i].body = body;
            if longer.len() > headings[i].title.len() {
                headings[i].title = longer;
            }
        }
    }
    let mut keep = keep.into_iter();
    headings.retain(|_| keep.next() == Some(true));
    headings
}
/// Where to cut `text[start..end]` into pieces of about `target` UTF-16 units: where a paragraph
/// starts, else at a line start, and inside a line only when that line alone is far too long.
fn cuts(text: &str, start: usize, end: usize, target: usize, paragraphs: &[usize]) -> Vec<usize> {
    let units = |s: &str| s.encode_utf16().count();
    let mut left = units(&text[start..end]);
    let mut count = 0;
    let mut out = Vec::new();
    for (offset, _, next) in source_lines(&text[start..end]) {
        let (offset, next) = (start + offset, start + next);
        let starts_paragraph = paragraphs.binary_search(&offset).is_ok();
        let line = units(&text[offset..next]);
        // A short rest stays with the piece before it.
        if left * 4 >= target
            && count >= target
            && (starts_paragraph || count * 2 >= target * 3 || count + line >= target * 2)
        {
            out.push(offset);
            count = 0;
        }
        if count + line >= target * 2 {
            let mut rest = left;
            let mut ended = false;
            for (i, c) in text[offset..next].char_indices() {
                let closing = matches!(c, '”' | '’' | '」' | '』' | '"' | '）' | ')');
                if rest * 4 >= target
                    && (count >= target * 2 || count >= target && ended && !closing)
                {
                    out.push(offset + i);
                    count = 0;
                }
                ended = matches!(c, '。' | '！' | '？' | '.' | '!' | '?') || ended && closing;
                count += c.len_utf16();
                rest -= c.len_utf16();
            }
        } else {
            count += line;
        }
        left -= line;
    }
    out
}
pub fn split(text: &str, pattern: &str, max: u32, chunk: u32) -> Result<Vec<Section>, AppError> {
    let rx = regex(pattern, max)?;
    let mut headings = Vec::new();
    for (start, line, body) in source_lines(text) {
        let trimmed = line.trim();
        if !trimmed.is_empty()
            && trimmed.chars().take(max as usize + 1).count() <= max as usize
            && rx.is_match(trimmed).map_err(|e| rx_error(&e.to_string()))?
        {
            headings.push(Heading {
                start,
                body,
                title: trimmed.to_owned(),
            });
        }
    }
    let mut headings = tidy(text, headings);
    let chunk = chunk.max(1) as usize;
    let mut paragraphs = None;
    let mut starts = Vec::new();
    if headings.len() >= 2 {
        if text[..headings[0].start].trim().is_empty() {
            headings[0].start = 0;
        } else {
            starts.push((0, 0, "Preface".to_string(), false));
        }
        // One stray heading match must not make a document of several megabytes.
        let long = chunk.max(10_000) * 10;
        let ends: Vec<usize> = headings
            .iter()
            .map(|h| h.start)
            .skip(usize::from(starts.is_empty()))
            .chain([text.len()])
            .collect();
        starts.extend(
            headings
                .into_iter()
                .map(|h| (h.start, h.body, h.title, false)),
        );
        starts = starts
            .into_iter()
            .zip(ends)
            .flat_map(|(section, end)| {
                let start = section.0;
                let mut pieces = Vec::new();
                // UTF-8 is never shorter than UTF-16, so most sections need no count.
                if end - start > long && text[start..end].encode_utf16().count() > long {
                    let paragraphs = paragraphs.get_or_insert_with(|| paragraph_offsets(text));
                    pieces = cuts(text, start, end, long / 2, paragraphs)
                        .into_iter()
                        .filter(|at| *at > section.1)
                        .map(|at| (at, at, section.2.clone(), true))
                        .collect();
                }
                pieces.insert(0, section);
                pieces
            })
            .collect();
    } else {
        starts = [0]
            .into_iter()
            .chain(cuts(text, 0, text.len(), chunk, &paragraph_offsets(text)))
            .enumerate()
            .map(|(i, at)| (at, at, format!("Part {}", i + 1), false))
            .collect();
    }
    let mut global = 0;
    let mut result = Vec::with_capacity(starts.len());
    let ends: Vec<usize> = starts
        .iter()
        .map(|s| s.0)
        .skip(1)
        .chain([text.len()])
        .collect();
    for ((start, heading_end, title, continued), end) in starts.into_iter().zip(ends) {
        let chars = text[start..end].encode_utf16().count() as u64;
        result.push(Section {
            title,
            start,
            end,
            start_char: global,
            chars,
            heading_end,
            continued,
        });
        global += chars;
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fewer_than_two_headings_use_parts_without_losing_utf16_text() {
        for prefix in ["", "Chapter 1\n"] {
            let text = format!("{prefix}{}", "abc😀\n\n".repeat(20));
            let parts = split(&text, "^Chapter [0-9]+$", 40, 15).unwrap();
            assert!(parts.len() > 2);
            assert!(
                parts
                    .iter()
                    .enumerate()
                    .all(|(i, s)| s.title == format!("Part {}", i + 1))
            );
            assert_eq!(
                parts
                    .iter()
                    .map(|s| &text[s.start..s.end])
                    .collect::<String>(),
                text
            );
            assert_eq!(
                parts.iter().map(|s| s.chars).sum::<u64>(),
                text.encode_utf16().count() as u64
            );
        }
    }
    #[test]
    fn two_headings_keep_chapter_split() {
        let parts = split("Chapter 1\none\nChapter 2\ntwo", "^Chapter [0-9]+$", 40, 2).unwrap();
        assert_eq!(
            parts.iter().map(|s| s.title.as_str()).collect::<Vec<_>>(),
            ["Chapter 1", "Chapter 2"]
        );
    }
}

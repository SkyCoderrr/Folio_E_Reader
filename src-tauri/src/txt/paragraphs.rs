use crate::contract::TxtParagraphMode;
const BLANK: [char; 3] = [' ', '\u{3000}', '\t'];
fn cjk(c: char) -> bool {
    matches!(c as u32, 0x2e80..=0x9fff | 0xf900..=0xfaff | 0xff01..=0xff60 | 0x20000..=0x323af)
}
fn hangul(c: char) -> bool {
    matches!(c as u32, 0x1100..=0x11ff | 0xac00..=0xd7a3)
}
/// Whether a character takes two columns.
pub(crate) fn wide(c: char) -> bool {
    !c.is_ascii() && (cjk(c) || hangul(c))
}
/// Marks that Chinese and Latin text share. Chinese text sets them full width.
fn shared(c: char) -> bool {
    matches!(c, '‘' | '’' | '“' | '”' | '—' | '…' | '·')
}
fn terminal(text: &str) -> bool {
    text.ends_with([
        '.', '!', '?', '。', '．', '！', '？', '：', '…', '”', '"', '」', '』',
    ])
}
// Preserve source byte positions, including CRLF as two source code units.
pub(crate) fn source_lines(text: &str) -> impl Iterator<Item = (usize, &str, usize)> {
    let mut offset = 0;
    std::iter::from_fn(move || {
        if offset >= text.len() {
            return None;
        }
        let start = offset;
        let end = text[start..]
            .find(['\r', '\n'])
            .map_or(text.len(), |i| start + i);
        offset = end;
        if offset < text.len() {
            offset += if text[end..].starts_with("\r\n") {
                2
            } else {
                1
            };
        }
        Some((start, &text[start..end], offset))
    })
}
/// One source line. Widths and indents are in columns: a full-width character takes two.
struct Line<'a> {
    text: &'a str,
    start: usize,
    indent: usize,
    width: usize,
    /// An entry of a contents list. It is a line of its own and says nothing about the prose.
    entry: bool,
}
impl Line<'_> {
    fn right(&self) -> usize {
        self.indent + self.width
    }
    fn blank(&self) -> bool {
        self.text.is_empty()
    }
    /// Whether the line starts with a small letter; None when that says nothing: no letter with
    /// a case, or the word "I".
    fn small(&self) -> Option<bool> {
        if self
            .text
            .strip_prefix('I')
            .is_some_and(|rest| rest.starts_with([' ', '\'', '’']))
        {
            return None;
        }
        let c = self.text.chars().find(|c| c.is_alphanumeric())?;
        (c.is_lowercase() || c.is_uppercase()).then(|| c.is_lowercase())
    }
}
fn lines<'a>(text: &'a str, cjk_text: bool, entries: &[usize]) -> Vec<Line<'a>> {
    source_lines(text)
        .map(|(start, raw, _)| {
            let body = raw.trim_start_matches(BLANK);
            let indent = raw[..raw.len() - body.len()]
                .chars()
                .map(|c| match c {
                    '\t' => 4,
                    ' ' => 1,
                    _ => 2,
                })
                .sum();
            let text = body.trim_end_matches(BLANK);
            let width = text
                .chars()
                .map(|c| 1 + usize::from(wide(c) || cjk_text && shared(c)))
                .sum();
            Line {
                text,
                start,
                indent,
                width,
                entry: entries.binary_search(&start).is_ok(),
            }
        })
        .collect()
}
fn east_asian(text: &str) -> bool {
    let (mut wide, mut narrow) = (0, 0);
    for c in text.chars() {
        wide += usize::from(!c.is_ascii() && cjk(c));
        narrow += usize::from(c.is_ascii_alphanumeric());
    }
    wide * 2 > narrow
}

/// How a text is laid out: whether its lines were wrapped by hand, and at what width.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Shape {
    pub join: bool,
    pub cjk: bool,
    width: usize,
}
/// Enough of a large text to judge its layout and language, taken evenly from all of it.
pub fn sample(text: &str) -> std::borrow::Cow<'_, str> {
    const PIECES: usize = 16;
    const PIECE: usize = 64 * 1024;
    if text.len() <= PIECES * PIECE {
        return text.into();
    }
    (0..PIECES)
        .map(|i| {
            let start = text.floor_char_boundary(text.len() / PIECES * i);
            let end = text.floor_char_boundary(start + PIECE);
            let piece = &text[start..end];
            // Half a line would look like a short one.
            let first = if i == 0 {
                0
            } else {
                piece.find('\n').map_or(0, |n| n + 1)
            };
            let last = piece.rfind('\n').map_or(piece.len(), |n| n + 1);
            &piece[first.min(last)..last]
        })
        .collect::<String>()
        .into()
}
pub fn shape(text: &str) -> Shape {
    let cjk = east_asian(text);
    shape_of(&lines(text, cjk, &[]), cjk, None)
}
/// Hand-wrapped prose has many lines of nearly the full width that stop in mid-sentence.
/// `book` is the shape of the whole text; a chapter that is too short to tell follows it.
fn shape_of(lines: &[Line], cjk: bool, book: Option<Shape>) -> Shape {
    let filled: Vec<&Line> = lines.iter().filter(|l| !l.blank() && !l.entry).collect();
    let mut widths: Vec<usize> = filled.iter().map(|l| l.width).collect();
    widths.sort_unstable();
    // A few longer lines (a web address, a heading) do not set the wrap width.
    let mut width = widths.get(widths.len() * 19 / 20).copied().unwrap_or(0);
    let open = filled.iter().filter(|l| !terminal(l.text));
    let unfinished = open.clone().count();
    let full = open.filter(|l| l.width * 5 >= width * 4).count();
    let mut join = width >= 30 && full >= 2 && full * 2 > unfinished && full * 4 >= filled.len();
    if !join && let Some(book) = book.filter(|b| b.join && width * 10 <= b.width * 11) {
        join = true;
        width = book.width;
    }
    if join && !cjk {
        // Verse has lines of similar width too, but nearly all of them start with a capital.
        let (mut small, mut capital) = (0, 0);
        for pair in lines.windows(2) {
            if pair[0].width * 5 >= width * 4
                && !terminal(pair[0].text)
                && pair[1].indent < pair[0].indent + 2
            {
                match pair[1].small() {
                    Some(true) => small += 1,
                    Some(false) => capital += 1,
                    None => {}
                }
            }
        }
        join = capital < 2 || capital <= small;
    }
    Shape { join, cjk, width }
}

/// Lines set in from the margin, with no blank line between them: verse, or a quoted passage.
#[derive(Clone, Copy)]
struct Block {
    reach: usize,
    prose: bool,
}
impl Block {
    fn of(lines: &[Line], edge: usize) -> Self {
        let block = lines
            .iter()
            .take_while(|l| !l.blank() && l.indent >= edge)
            .collect::<Vec<_>>();
        let small = block.iter().skip(1).filter(|l| l.small() == Some(true));
        let capital = block.iter().skip(1).filter(|l| l.small() == Some(false));
        Self {
            reach: block.iter().map(|l| l.right()).max().unwrap_or(0),
            prose: small.count() > capital.count(),
        }
    }
}
/// For each line, whether a paragraph starts there. In wrapped text the first sign counts:
/// a blank line, an indent, or a line that ends well before the wrap width.
fn starts(lines: &[Line], shape: Shape, mode: TxtParagraphMode) -> Vec<bool> {
    let mut indents: Vec<usize> = lines
        .iter()
        .filter(|l| !l.blank())
        .map(|l| l.indent)
        .collect();
    indents.sort_unstable();
    let filled = indents.len();
    // The margin is the smallest indent that is not an exception.
    let margin = indents.get(filled / 10).copied().unwrap_or(0);
    let edge = margin + 2;
    let marked = lines.len() - filled + indents.iter().filter(|i| **i >= edge).count();
    let unmarked = marked * 20 < filled;
    let mut block: Option<Block> = None;
    let mut out = vec![false; lines.len()];
    for i in 0..lines.len() {
        let line = &lines[i];
        let last = i
            .checked_sub(1)
            .map(|i| &lines[i])
            .filter(|l| !l.blank() && !line.blank());
        let inside = block.filter(|_| last.is_some());
        block = (!line.blank() && line.indent >= edge)
            .then(|| inside.unwrap_or_else(|| Block::of(&lines[i..], edge)));
        out[i] = match (last, mode) {
            (None, _) => !line.blank(),
            // In Chinese an entry fits its line, so the next line is something else.
            (Some(last), _) if line.entry || last.entry && shape.cjk => true,
            (_, TxtParagraphMode::Blank) => false,
            (Some(last), _) if shape.join => {
                let small = !shape.cjk && line.small() == Some(true);
                let full_width = margin + shape.width;
                if let Some(own) = block {
                    // Only wrapped prose runs on; a line of verse or an indented first line does not.
                    if shape.cjk {
                        let cut = last.right() + 4 >= full_width && !terminal(last.text);
                        !(inside.is_some() && cut && line.indent <= last.indent)
                    } else {
                        let full = last.right() * 4 >= inside.map_or(full_width, |b| b.reach) * 3;
                        let quoted = inside.is_some() && own.prose && line.indent < last.indent + 2;
                        !(full && (small || quoted))
                    }
                } else {
                    // Where the next word had room, the writer ended the line, not the wrapping.
                    let room = full_width.saturating_sub(last.right());
                    let ended = terminal(last.text);
                    if shape.cjk {
                        room * 5 >= shape.width || unmarked && ended && room >= 6
                    } else {
                        let word = line.text.split(' ').next().unwrap_or_default();
                        let spare = room.saturating_sub(word.len()) * 10 / shape.width.max(1);
                        let capital = line.small() == Some(false);
                        !small
                            && (room * 5 >= shape.width * 2
                                || unmarked && ended && spare >= 1
                                || capital && !ended && spare >= 2)
                    }
                }
            }
            _ => true,
        };
    }
    out
}
/// Byte offsets where paragraphs start, for cutting a text without headings.
pub(crate) fn paragraph_offsets(text: &str) -> Vec<usize> {
    let cjk = east_asian(text);
    let lines = lines(text, cjk, &[]);
    let starts = starts(&lines, shape_of(&lines, cjk, None), TxtParagraphMode::Auto);
    lines
        .iter()
        .zip(starts)
        .filter(|(_, start)| *start)
        .map(|(line, _)| line.start)
        .collect()
}
pub fn paragraphs(text: &str, mode: TxtParagraphMode) -> Vec<String> {
    paragraphs_in(text, mode, None)
}
pub fn paragraphs_in(text: &str, mode: TxtParagraphMode, book: Option<Shape>) -> Vec<String> {
    paragraphs_with(text, mode, book, &[])
}
/// `entries` are the offsets of lines that belong to a contents list.
pub(crate) fn paragraphs_with(
    text: &str,
    mode: TxtParagraphMode,
    book: Option<Shape>,
    entries: &[usize],
) -> Vec<String> {
    let cjk = book.map_or_else(|| east_asian(text), |b| b.cjk);
    let lines = lines(text, cjk, entries);
    let shape = match mode {
        TxtParagraphMode::Auto => shape_of(&lines, cjk, book),
        _ => Shape {
            join: mode == TxtParagraphMode::Blank,
            cjk,
            width: 0,
        },
    };
    let mut out = Vec::new();
    let mut current = String::new();
    let mut blanks = 0;
    for (line, start) in lines.iter().zip(starts(&lines, shape, mode)) {
        if (start || line.blank()) && !current.is_empty() {
            out.push(std::mem::take(&mut current));
        }
        if line.blank() {
            blanks += 1;
            if blanks <= 2 {
                out.push(String::new());
            }
            continue;
        }
        blanks = 0;
        if spaced(&current, line.text, cjk) {
            current.push(' ');
        }
        current.push_str(line.text);
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}
/// Whether joining two lines needs a space. Chinese has none, and a word broken after its own
/// hyphen or a dash is already complete.
fn spaced(before: &str, after: &str, cjk_text: bool) -> bool {
    let tight = |c: char| cjk(c) || cjk_text && shared(c);
    let mut end = before.chars().rev();
    let Some(last) = end.next() else { return false };
    !(tight(last)
        || after.chars().next().is_some_and(tight)
        || matches!(last, '-' | '—') && end.next().is_some_and(|c| !c.is_whitespace()))
}

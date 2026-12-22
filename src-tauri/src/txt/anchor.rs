//! Keeps saved places when a text is prepared differently (new rules, another encoding, a newer
//! generator). A locator counts characters as the page shows them, which is not quite the source:
//! indents and line ends are gone. So a place is first found in the source, then in the new pages.
use super::{
    old_pages::{OldPages, Rules},
    paragraphs::Shape,
    split::Section,
};
use crate::contract::Locator;

/// How a place is carried over.
#[derive(Clone, Copy)]
pub enum By<'a> {
    /// By the page it was made on.
    Page(&'a OldPages<'a>),
    /// By how far into the text it is. Nothing else means anything when the text itself was read in
    /// another encoding.
    Share(f64),
}
/// The newly prepared text.
pub struct Prepared<'a> {
    pub text: &'a str,
    pub sections: &'a [Section],
    pub shape: Shape,
    pub rules: Rules,
    pub total: u64,
}
pub(super) fn units(text: &str) -> u64 {
    text.encode_utf16().count() as u64
}
/// The byte offset `count` UTF-16 units into `text`.
pub(super) fn advance(text: &str, count: u64) -> usize {
    let mut seen = 0;
    text.char_indices()
        .find(|(_, c)| {
            let here = seen >= count;
            seen += c.len_utf16() as u64;
            here
        })
        .map_or(text.len(), |(i, _)| i)
}
impl Prepared<'_> {
    fn section_at(&self, byte: usize) -> usize {
        self.sections
            .partition_point(|s| s.start <= byte)
            .saturating_sub(1)
    }
    pub(super) fn byte_at(&self, source: u64) -> usize {
        let i = self.sections.partition_point(|s| s.start_char <= source);
        let Some(section) = self.sections.get(i.saturating_sub(1)) else {
            return 0;
        };
        section.start + advance(&self.text[section.start..], source - section.start_char)
    }
    /// The first character of the chapter that holds offset `source` of the text. An offset at
    /// blank space belongs to what follows: version 1 ended its parts before the blank lines.
    pub fn chapter_start(&self, source: u64) -> Option<u64> {
        if source >= self.total {
            return None;
        }
        let rest = &self.text[self.byte_at(source)..];
        let index = self.section_at(self.text.len() - rest.trim_start().len());
        self.sections[..=index]
            .iter()
            .rfind(|s| !s.continued)
            .map(|s| s.start_char)
    }
    /// The place nearest to `near` where the text reads like `snippet`, spacing aside.
    fn find(&self, snippet: &str, near: usize) -> Option<usize> {
        const RADIUS: usize = 32 * 1024;
        let wanted: Vec<char> = snippet.chars().filter(|c| !c.is_whitespace()).collect();
        let from = self.text.floor_char_boundary(near.saturating_sub(RADIUS));
        let to = self
            .text
            .floor_char_boundary((near + RADIUS).min(self.text.len()));
        let window: Vec<(usize, char)> = self.text[from..to]
            .char_indices()
            .filter(|(_, c)| !c.is_whitespace())
            .collect();
        if wanted.is_empty() {
            return None;
        }
        window
            .windows(wanted.len())
            .filter(|w| w.iter().zip(&wanted).all(|((_, a), b)| a == b))
            .map(|w| from + w[0].0)
            .min_by_key(|at| at.abs_diff(near))
    }
    /// Moves a locator to these pages.
    pub fn relocate(&self, old: &Locator, by: By) -> Option<Locator> {
        old.global_char_offset?;
        let (byte, at_title) = match by {
            By::Share(share) => (self.byte_at((share * self.total as f64) as u64), false),
            By::Page(pages) => {
                let near = pages.source_of(old)?;
                let byte = self.find(&old.snippet, near).unwrap_or(near);
                (byte, old.char_offset == 0)
            }
        };
        let index = self.section_at(byte);
        let section = self.sections.get(index)?;
        let mut page = String::new();
        if !section.continued {
            page.push_str(&section.title);
        }
        let title = page.len();
        page.extend(section.paragraphs(self.text, self.rules.mode, self.shape));
        // Pages keep every character that is not a space, so counting those finds the place.
        let at = if byte < section.heading_end {
            0
        } else {
            let ink = |c: &char| !c.is_whitespace();
            let before = self.text[section.heading_end..byte]
                .chars()
                .filter(ink)
                .count();
            if at_title && before == 0 {
                0
            } else {
                page[title..]
                    .char_indices()
                    .filter(|(_, c)| ink(c))
                    .nth(before)
                    .map_or(page.len(), |(i, _)| title + i)
            }
        };
        let char_offset = units(&page[..at]);
        let within = char_offset as f64 / units(&page).max(1) as f64;
        Some(Locator {
            section_index: index as u32,
            cfi: None,
            char_offset,
            global_char_offset: Some(section.start_char + char_offset.min(section.chars)),
            // 1 means the end of the book was on screen, wherever its first line is.
            progress: if old.progress >= 1.0 {
                old.progress
            } else {
                ((section.start_char as f64 + section.chars as f64 * within)
                    / self.total.max(1) as f64)
                    .clamp(0.0, 1.0)
            },
            snippet: snippet(&page[at..]),
        })
    }
}
/// As the reader makes it: at most 32 UTF-16 units with single spaces.
fn snippet(page: &str) -> String {
    let start = &page[..advance(page, 64)];
    let text = start.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut left = 32;
    text.chars()
        .take_while(|c| {
            let fits = c.len_utf16() <= left;
            left = left.saturating_sub(c.len_utf16());
            fits
        })
        .collect()
}

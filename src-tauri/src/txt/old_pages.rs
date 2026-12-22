//! The pages of an earlier preparation. A saved place counts the characters of the page it was
//! made on, where lines may be joined with a space or not, so those pages are made again, by the
//! rules of that time, to see where in the text the place is.
use super::{
    anchor::{Prepared, advance, units},
    cache::GENERATOR_VERSION,
    first,
    split::{self, Section},
};
use crate::{
    contract::{Locator, TxtParagraphMode},
    settings::migrations::OLD_CHAPTER_REGEX,
};
use serde::{Deserialize, Serialize};
use std::{cell::RefCell, collections::HashMap, rc::Rc};

/// What decides the pages of a text, apart from its encoding.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    pub generator: u32,
    pub pattern: String,
    pub heading_max: u32,
    pub chunk: u32,
    pub mode: TxtParagraphMode,
}
impl Rules {
    fn split(&self, text: &str) -> Vec<Section> {
        let split = if self.generator == 1 {
            first::split
        } else {
            split::split
        };
        split(text, &self.pattern, self.heading_max, self.chunk).unwrap_or_default()
    }
}
/// The preparation that a place belongs to.
pub enum Origin {
    Known(Rules),
    /// Version 1 left no record of its rules.
    FirstVersion,
    /// Nor did the first builds of version 2.
    Unrecorded,
}
/// Rules, start and end of a section, and whether it has no title.
type Key = (usize, usize, usize, bool);
struct Page {
    text: String,
    title: usize,
    /// Where the section and the text under its title start in the source.
    start: usize,
    body: usize,
}
pub struct OldPages<'a> {
    now: &'a Prepared<'a>,
    /// All rules the pages may have been made by, the likeliest first.
    rules: Vec<(Rules, Rc<Vec<Section>>)>,
    /// By rules and section. Many bookmarks can be in one long section.
    pages: RefCell<HashMap<Key, Rc<Page>>>,
}
fn ink(c: &char) -> bool {
    !c.is_whitespace()
}
impl Page {
    fn shows(&self, place: &Locator) -> bool {
        let mut page = self.text[advance(&self.text, place.char_offset)..]
            .chars()
            .filter(ink);
        let mut snippet = place.snippet.chars().filter(ink);
        snippet.all(|c| page.next() == Some(c))
    }
    /// Pages keep every character that is not a space, so counting those finds the place.
    fn source(&self, text: &str, place: &Locator) -> usize {
        let at = advance(&self.text, place.char_offset);
        let (from, before) = if at < self.title {
            (self.start, 0)
        } else {
            let before = self.text[self.title..at].chars().filter(ink).count();
            (self.body, before)
        };
        text[from..]
            .char_indices()
            .filter(|(_, c)| ink(c))
            .nth(before)
            .map_or(text.len(), |(i, _)| from + i)
    }
}
impl<'a> OldPages<'a> {
    pub fn new(now: &'a Prepared<'a>, origin: Origin) -> Self {
        let (generator, patterns) = match origin {
            Origin::Known(rules) => {
                let sections = Rc::new(rules.split(now.text));
                return Self {
                    now,
                    rules: vec![(rules, sections)],
                    pages: RefCell::default(),
                };
            }
            // The default pattern of that time has been replaced in the settings since.
            Origin::FirstVersion => (1, vec![&*now.rules.pattern, OLD_CHAPTER_REGEX]),
            Origin::Unrecorded => (GENERATOR_VERSION, vec![&*now.rules.pattern]),
        };
        let split: Vec<_> = patterns
            .into_iter()
            .map(|pattern| {
                let rules = Rules {
                    generator,
                    pattern: pattern.to_owned(),
                    ..now.rules.clone()
                };
                let sections = Rc::new(rules.split(now.text));
                (rules, sections)
            })
            .collect();
        let mut modes = vec![now.rules.mode];
        for mode in [
            TxtParagraphMode::Auto,
            TxtParagraphMode::Line,
            TxtParagraphMode::Blank,
        ] {
            if !modes.contains(&mode) {
                modes.push(mode);
            }
        }
        let with = |mode| {
            split.iter().map(move |(rules, sections)| {
                let rules = Rules {
                    mode,
                    ..rules.clone()
                };
                (rules, sections.clone())
            })
        };
        Self {
            now,
            rules: modes.into_iter().flat_map(with).collect(),
            pages: RefCell::default(),
        }
    }
    fn page(&self, index: usize, section: &Section) -> Rc<Page> {
        let mut pages = self.pages.borrow_mut();
        let key = (index, section.start, section.end, section.title.is_empty());
        let page = pages.entry(key).or_insert_with(|| {
            let mode = self.rules[index].0.mode;
            let mut text = String::new();
            if !section.continued {
                text.push_str(&section.title);
            }
            let title = text.len();
            text.extend(if self.rules[index].0.generator == 1 {
                first::paragraphs(&self.now.text[section.heading_end..section.end], mode)
            } else {
                section.paragraphs(self.now.text, mode, self.now.shape)
            });
            Rc::new(Page {
                text,
                title,
                start: section.start,
                body: section.heading_end,
            })
        });
        page.clone()
    }
    /// Where in the source a place is.
    pub fn source_of(&self, place: &Locator) -> Option<usize> {
        let global = place.global_char_offset?;
        let text = self.now.text;
        // The first page that the place fits on, and the first that also has its words there.
        let (mut fits, mut shows) = (None, None);
        for (index, (_, sections)) in self.rules.iter().enumerate() {
            let Some(section) = sections
                .get(place.section_index as usize)
                .filter(|s| s.start_char + place.char_offset.min(s.chars) == global)
            else {
                continue;
            };
            let page = self.page(index, section);
            let at = page.source(text, place);
            fits.get_or_insert(at);
            if !page.shows(place) {
                continue;
            }
            shows.get_or_insert(at);
            // Lines that start alike can deceive. The progress also tells how long the page was;
            // it is 1 wherever the end of the book was on screen.
            let within = place.char_offset as f64 / units(&page.text).max(1) as f64;
            let progress = (section.start_char as f64 + section.chars as f64 * within)
                / self.now.total.max(1) as f64;
            if (progress - place.progress).abs() < 1e-9 {
                return Some(at);
            }
        }
        shows.or_else(|| {
            // Split by rules that are gone. The place still says where its section starts.
            let start = self.now.byte_at(global.saturating_sub(place.char_offset));
            let bytes = usize::try_from(place.char_offset).ok()?.saturating_mul(8);
            let end = text.floor_char_boundary(start.saturating_add(bytes.max(1 << 16)));
            let section = Section::untitled(start, end);
            for index in 0..self.rules.len() {
                let page = self.page(index, &section);
                let at = page.source(text, place);
                if page.shows(place) {
                    return Some(at);
                }
                fits.get_or_insert(at);
            }
            fits
        })
    }
}

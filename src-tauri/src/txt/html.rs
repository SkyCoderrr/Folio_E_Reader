use super::{
    paragraphs::{Shape, paragraphs},
    split::Section,
};
use crate::contract::TxtParagraphMode;
use std::io::{Read, Seek, SeekFrom};
const START: &str = "<!doctype html>";
const END: &str = "</body></html>";
pub fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}
pub fn render(title: &str, body: &str, lang: &str, mode: TxtParagraphMode) -> String {
    page(title, &paragraphs(body, mode), lang)
}
/// The page of a section. `book` is the shape of the whole text, so short chapters are laid out
/// like the others.
pub fn section(s: &Section, text: &str, lang: &str, mode: TxtParagraphMode, book: Shape) -> String {
    let title = if s.continued { "" } else { &s.title };
    page(title, &s.paragraphs(text, mode, book), lang)
}
/// An empty title gives no heading: the text continues the section before it.
fn page(title: &str, paragraphs: &[String], lang: &str) -> String {
    let mut out = format!(
        "{START}<html lang=\"{}\"><head><meta charset=\"utf-8\"></head><body>",
        escape(lang)
    );
    if !title.is_empty() {
        out.push_str("<h2>");
        out.push_str(&escape(title));
        out.push_str("</h2>");
    }
    for p in paragraphs {
        out.push_str("<p>");
        out.push_str(&escape(p));
        out.push_str("</p>");
    }
    out.push_str(END);
    out
}
/// Whether a stored page has its content. After a power loss a file can be empty, or have its
/// full size and hold zeros from some point on.
pub fn is_whole(mut page: impl Read + Seek) -> bool {
    let mut start = [0; START.len()];
    let mut end = [0; END.len()];
    page.read_exact(&mut start).is_ok()
        && page.seek(SeekFrom::End(-(END.len() as i64))).is_ok()
        && page.read_exact(&mut end).is_ok()
        && start == START.as_bytes()
        && end == END.as_bytes()
}

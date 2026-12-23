//! The reading position, bookmarks and read marks of a TXT book, moved along when its pages change.
use super::{
    anchor::{By, Prepared},
    old_pages::{OldPages, Origin, Rules},
    *,
};
use serde::{Deserialize, Serialize};
use std::{cell::RefCell, collections::BTreeMap, rc::Rc};

/// Which preparation the saved places of a book belong to. Kept in books.meta_json.txtBasis.
#[derive(Serialize, Deserialize, Default)]
pub(super) struct Basis {
    pub params: Option<String>,
    encoding: Option<String>,
    /// By `params`: the rules of the current pages and of those the originals belong to.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    rules: BTreeMap<String, Rules>,
    /// Places as they were before the encoding changed, by bookmark id, or `POSITION`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    originals: BTreeMap<String, Original>,
}
const POSITION: &str = "position";
/// Text read in another encoding cannot be searched for the old place, so a place moved there is
/// a guess. The real one stays here until its encoding returns, or the reader goes elsewhere.
#[derive(Serialize, Deserialize)]
struct Original {
    place: Place,
    encoding: String,
    params: Option<String>,
    share: f64,
    /// The guess made from it.
    moved_to: Locator,
}
#[derive(Clone, Serialize, Deserialize)]
struct Place {
    locator: Locator,
    title: Option<String>,
    snippet: Option<String>,
}
impl Place {
    /// How far into the text it is. The offset cannot tell: pages lack indents and line ends.
    fn share(&self, total: Option<u64>) -> f64 {
        let old = &self.locator;
        match (old.global_char_offset, total) {
            // 1 means that the end was on screen. The place is the first line there.
            (Some(at), Some(total)) if old.progress >= 1.0 && total > 0 => {
                (at as f64 / total as f64).min(1.0)
            }
            _ => old.progress,
        }
    }
}
/// Whether the reader has left a place that was guessed. Showing it saves it again as laid out
/// then, which can be up to a page before it (page snapping) or a line after it.
fn moved(from: &Locator, to: &Locator) -> bool {
    const LINE: u64 = 100;
    const PAGE: u64 = 4096;
    let (from, to) = match (from.global_char_offset, to.global_char_offset) {
        (Some(from), Some(to)) => (from, to),
        _ if from.section_index != to.section_index => return true,
        _ => (from.char_offset, to.char_offset),
    };
    to > from + LINE || from > to + PAGE
}
/// What `Basis` turns into. `encoding` is the one the new pages were read in.
struct Move<'a> {
    text: &'a Prepared<'a>,
    old: Basis,
    old_total: Option<u64>,
    encoding: &'a str,
    params: &'a str,
    originals: BTreeMap<String, Original>,
    /// Pages of earlier preparations, by `params`. Making them takes a while.
    pages: RefCell<BTreeMap<Option<String>, Rc<OldPages<'a>>>>,
}
impl<'a> Move<'a> {
    fn pages(&self, params: Option<&str>) -> Rc<OldPages<'a>> {
        let mut pages = self.pages.borrow_mut();
        let made = pages.entry(params.map(str::to_owned)).or_insert_with(|| {
            let origin = match params {
                None => Origin::FirstVersion,
                Some(params) => match self.old.rules.get(params) {
                    Some(rules) => Origin::Known(rules.clone()),
                    None => Origin::Unrecorded,
                },
            };
            Rc::new(OldPages::new(self.text, origin))
        });
        made.clone()
    }
    fn by_page(&self, from: &Place, params: Option<&str>) -> Option<Place> {
        self.on(from, By::Page(&self.pages(params)))
    }
    /// The place in the new pages. None when it cannot be moved; it stays as it is then.
    fn place(&mut self, key: String, now: Place) -> Option<Place> {
        let same_text = self
            .old
            .encoding
            .as_deref()
            .is_none_or(|e| e == self.encoding);
        let original = self
            .old
            .originals
            .remove(&key)
            .filter(|o| !moved(&o.moved_to, &now.locator));
        let Some(mut original) = original else {
            if same_text {
                return self.by_page(&now, self.old.params.as_deref());
            }
            let share = now.share(self.old_total);
            let new = self.on(&now, By::Share(share))?;
            let original = Original {
                share,
                encoding: self.old.encoding.clone().unwrap_or_default(),
                params: self.old.params.clone(),
                moved_to: new.locator.clone(),
                place: now,
            };
            self.originals.insert(key, original);
            return Some(new);
        };
        if original.encoding == self.encoding {
            // The same pages again need no search.
            return if original.params.as_deref() == Some(self.params) {
                Some(original.place)
            } else {
                self.by_page(&original.place, original.params.as_deref())
            };
        }
        let new = if same_text {
            self.by_page(&now, self.old.params.as_deref())
        } else {
            // Guessing from the last guess would add up the errors.
            self.on(&original.place, By::Share(original.share))
        }?;
        original.moved_to = new.locator.clone();
        self.originals.insert(key, original);
        Some(new)
    }
    fn on(&self, from: &Place, by: By) -> Option<Place> {
        let locator = self.text.relocate(&from.locator, by)?;
        let title = &self.text.sections[locator.section_index as usize].title;
        Some(Place {
            // The label names the new chapter. Text read in the wrong encoding goes too.
            title: from.title.as_ref().map(|_| title.clone()),
            snippet: from.snippet.as_ref().map(|snippet| match by {
                By::Share(_) => locator.snippet.clone(),
                By::Page(_) => snippet.clone(),
            }),
            locator,
        })
    }
}
/// Gives the read marks of a book to the chapters that now hold the places they were made for.
/// The keys are those of txtChapterKey in tocModel.ts. Marks of another encoding wait for it, and
/// the old rows stay, so going back to earlier rules finds them unchanged.
fn move_read_marks(
    tx: &rusqlite::Transaction,
    id: &str,
    encoding: &str,
    text: &Prepared,
) -> Result<(), AppError> {
    let prefix = format!("t:{encoding}@");
    let rows: Vec<(String, i64)> = tx
        .prepare("SELECT chapter_key,read_at FROM chapter_read WHERE book_id=?1")
        .and_then(|mut s| s.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect())
        .map_err(db_error)?;
    // A moved mark keeps its time and lies at or before its origin. Moving only the furthest one
    // of each time keeps marks from creeping backwards with every change of the rules.
    let mut visits: BTreeMap<i64, u64> = BTreeMap::new();
    for (key, read_at) in rows {
        if let Some(at) = key.strip_prefix(&prefix).and_then(|at| at.parse().ok()) {
            let furthest = visits.entry(read_at).or_insert(at);
            *furthest = at.max(*furthest);
        }
    }
    for (read_at, at) in visits {
        if let Some(start) = text.chapter_start(at) {
            tx.execute(
                "INSERT INTO chapter_read(book_id,chapter_key,read_at) VALUES (?1,?2,?3) ON CONFLICT(book_id,chapter_key) DO NOTHING",
                params![id, format!("{prefix}{start}"), read_at],
            )
            .map_err(db_error)?;
        }
    }
    Ok(())
}
fn to_json<T: Serialize>(value: &T) -> Result<String, AppError> {
    serde_json::to_string(value).map_err(db_error)
}
impl Database {
    pub(super) fn txt_basis(&self, id: &str) -> Result<Basis, AppError> {
        self.with(|c| {
            let (basis, encoding): (Option<String>, Option<String>) = c
                .query_row(
                    "SELECT json_extract(meta_json,'$.txtBasis'),(SELECT txt_detected_enc FROM book_prefs WHERE book_id=id) FROM books WHERE id=?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(db_error)?;
            let mut basis: Basis = basis
                .and_then(|json| serde_json::from_str(&json).ok())
                .unwrap_or_default();
            basis.encoding = basis.encoding.or(encoding);
            Ok(basis)
        })
    }
    /// Moves the reading position, bookmarks and read marks of a book to newly prepared pages.
    pub(super) fn txt_move_places(
        &self,
        manifest: &TxtManifest,
        params: &str,
        basis: Basis,
        text: &Prepared,
    ) -> Result<(), AppError> {
        if basis.params.as_deref() == Some(params) {
            return Ok(());
        }
        let id = &manifest.book_id;
        let encoding = super::enum_string(manifest.encoding)?;
        self.with(|c| {
            let tx = c.transaction().map_err(db_error)?;
            let old_total: Option<i64> = tx
                .query_row("SELECT total_chars FROM books WHERE id=?1", [id], |r| r.get(0))
                .map_err(db_error)?;
            let mut to = Move {
                text,
                old: basis,
                old_total: old_total.and_then(|n| n.try_into().ok()),
                encoding: &encoding,
                params,
                originals: BTreeMap::new(),
                pages: RefCell::default(),
            };
            type Row = (Option<i64>, String, Option<String>, Option<String>);
            let rows: Vec<Row> = tx
                .prepare("SELECT NULL,locator_json,NULL,NULL FROM positions WHERE book_id=?1 UNION ALL SELECT id,locator_json,chapter_title,snippet FROM bookmarks WHERE book_id=?1")
                .and_then(|mut s| {
                    s.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
                        .collect()
                })
                .map_err(db_error)?;
            for (bookmark, json, title, snippet) in rows {
                let key = bookmark.map_or_else(|| POSITION.to_owned(), |id| id.to_string());
                // Places that cannot be read or moved stay as they are.
                let Ok(locator) = serde_json::from_str(&json) else {
                    continue;
                };
                let now = Place {
                    locator,
                    title,
                    snippet,
                };
                let Some(new) = to.place(key, now) else {
                    continue;
                };
                let json = to_json(&new.locator)?;
                if let Some(bookmark) = bookmark {
                    tx.execute(
                        "UPDATE bookmarks SET locator_json=?2,progress=?3,chapter_title=?4,snippet=?5 WHERE id=?1",
                        params![bookmark, json, new.locator.progress, new.title, new.snippet],
                    )
                    .map_err(db_error)?;
                } else {
                    tx.execute(
                        "UPDATE positions SET locator_json=?2 WHERE book_id=?1",
                        params![id, json],
                    )
                    .map_err(db_error)?;
                    tx.execute(
                        "UPDATE books SET progress=?2 WHERE id=?1",
                        params![id, new.locator.progress],
                    )
                    .map_err(db_error)?;
                }
            }
            move_read_marks(&tx, id, &encoding, text)?;
            let mut rules = to.old.rules;
            rules.retain(|key, _| {
                to.originals
                    .values()
                    .any(|original| original.params.as_ref() == Some(key))
            });
            rules.insert(params.to_owned(), text.rules.clone());
            let basis = Basis {
                params: Some(params.to_owned()),
                encoding: Some(encoding.clone()),
                rules,
                originals: to.originals,
            };
            tx.execute(
                "UPDATE books SET meta_json=json_set(meta_json,'$.txtBasis',json(?2)) WHERE id=?1",
                params![id, to_json(&basis)?],
            )
            .map_err(db_error)?;
            tx.commit().map_err(db_error)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(section_index: u32, char_offset: u64, global: Option<u64>) -> Locator {
        Locator {
            section_index,
            cfi: None,
            char_offset,
            global_char_offset: global,
            progress: 0.3,
            snippet: String::new(),
        }
    }

    #[test]
    fn showing_a_guess_does_not_leave_it_but_reading_on_does() {
        let epub = |section, offset| at(section, offset, None);
        assert!(!moved(&epub(2, 5000), &epub(2, 5000)));
        assert!(!moved(&epub(2, 5000), &epub(2, 5100)));
        assert!(!moved(&epub(2, 5000), &epub(2, 1000)));
        assert!(moved(&epub(2, 5000), &epub(2, 5101)));
        assert!(moved(&epub(2, 5000), &epub(2, 900)));
        assert!(moved(&epub(2, 5000), &epub(3, 5000)));
        // TXT compares over the whole text, so a new chapter split is not a move.
        assert!(!moved(&at(2, 5000, Some(9000)), &at(0, 9000, Some(9000))));
    }
}

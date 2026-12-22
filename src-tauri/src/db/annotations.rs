//! Highlights and notes. They are what a reader wrote, so nothing here guesses: a place is only
//! changed by annotation_update, a stale write is refused, and the quote is never rewritten.
use super::*;
use rusqlite::{Connection, OptionalExtension, Row, params};

const QUOTE_MAX: usize = 4000;
const CONTEXT_MAX: usize = 64;
const NOTE_MAX: usize = 20_000;
const REPLACE_MAX: usize = 10_000;
const COLUMNS: &str = "a.id,a.book_id,a.section_index,a.start_char,a.end_char,a.cfi,a.progress,a.chapter_title,a.quote,a.prefix,a.suffix,a.color,a.note,a.created_at,a.updated_at";
const COLUMN_COUNT: usize = 15;

fn units(text: &str) -> usize {
    text.encode_utf16().count()
}
fn color_name(color: AnnotationColor) -> &'static str {
    match color {
        AnnotationColor::Amber => "amber",
        AnnotationColor::Green => "green",
        AnnotationColor::Blue => "blue",
        AnnotationColor::Rose => "rose",
    }
}
pub fn color(value: &serde_json::Value) -> Result<AnnotationColor, AppError> {
    serde_json::from_value(value.clone())
        .map_err(|_| invalid("color", "Expected amber, green, blue or rose"))
}
pub fn anchor(value: &serde_json::Value) -> Result<AnnotationAnchor, AppError> {
    for key in ["cfi", "chapterTitle"] {
        if value.get(key).is_none() {
            return Err(invalid("anchor", "Every anchor key is required"));
        }
    }
    let anchor: AnnotationAnchor = serde_json::from_value(value.clone())
        .map_err(|_| invalid("anchor", "Invalid anchor shape"))?;
    check_anchor(&anchor)?;
    Ok(anchor)
}
fn check_anchor(anchor: &AnnotationAnchor) -> Result<(), AppError> {
    if anchor.end_char <= anchor.start_char || anchor.end_char > SAFE_INTEGER {
        return Err(invalid("anchor", "Expected startChar < endChar"));
    }
    if !(0.0..=1.0).contains(&anchor.progress) {
        return Err(invalid("anchor", "Expected progress from 0 to 1"));
    }
    if anchor
        .cfi
        .as_ref()
        .is_some_and(|cfi| cfi.chars().count() > 4096)
    {
        return Err(invalid("anchor", "Maximum 4096 characters of CFI"));
    }
    Ok(())
}
/// A blank note is no note: clearing the text of one removes it.
fn note(text: Option<String>) -> Result<Option<String>, AppError> {
    let text = text.filter(|text| !text.trim().is_empty());
    if text.as_ref().is_some_and(|text| units(text) > NOTE_MAX) {
        return Err(invalid("note", "Maximum 20000 UTF-16 units"));
    }
    Ok(text)
}
/// One of `add` of annotations_replace, with the errors of annotation_add.
pub fn addition(value: &serde_json::Value) -> Result<AnnotationAddArgs, AppError> {
    anchor(&value["anchor"])?;
    color(&value["color"])?;
    if value.get("note").is_none() {
        return Err(invalid("note", "Expected string or null"));
    }
    serde_json::from_value(value.clone())
        .map_err(|_| invalid("add", "Expected the arguments of annotation_add"))
}
#[derive(Default)]
struct Patch {
    color: Option<AnnotationColor>,
    note: Option<Option<String>>,
    anchor: Option<AnnotationAnchor>,
}
fn patch(value: &serde_json::Value) -> Result<Patch, AppError> {
    let mut patch = Patch::default();
    let keys = value
        .as_object()
        .filter(|keys| !keys.is_empty())
        .ok_or_else(|| invalid("patch", "Expected color, note or anchor"))?;
    for (key, value) in keys {
        match key.as_str() {
            "color" => patch.color = Some(color(value)?),
            "anchor" => patch.anchor = Some(anchor(value)?),
            "note" => {
                let text = serde_json::from_value(value.clone())
                    .map_err(|_| invalid("note", "Expected string or null"))?;
                patch.note = Some(note(text)?);
            }
            _ => return Err(invalid("patch", "Only color, note and anchor can change")),
        }
    }
    Ok(patch)
}
fn rowid(id: &str) -> Result<i64, AppError> {
    id.parse::<i64>()
        .ok()
        .filter(|v| *v > 0 && v.to_string() == id)
        .ok_or_else(|| invalid("id", "Expected positive canonical decimal rowid"))
}
fn gone(id: &str) -> AppError {
    AppError::new(ErrorCode::AnnotationNotFound, "Annotation not found")
        .with_details(serde_json::json!({"id":id}))
}
fn offset(row: &Row<'_>, column: usize) -> rusqlite::Result<u64> {
    let value: i64 = row.get(column)?;
    value
        .try_into()
        .map_err(|_| rusqlite::Error::IntegralValueOutOfRange(column, value))
}
fn read(row: &Row<'_>) -> rusqlite::Result<Annotation> {
    let color: String = row.get(11)?;
    Ok(Annotation {
        id: row.get::<_, i64>(0)?.to_string(),
        book_id: row.get(1)?,
        anchor: AnnotationAnchor {
            section_index: row.get(2)?,
            start_char: offset(row, 3)?,
            end_char: offset(row, 4)?,
            cfi: row.get(5)?,
            progress: row.get(6)?,
            chapter_title: row.get(7)?,
        },
        quote: row.get(8)?,
        prefix: row.get(9)?,
        suffix: row.get(10)?,
        color: serde_json::from_value(color.into()).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(11, rusqlite::types::Type::Text, e.into())
        })?,
        note: row.get(12)?,
        created_at: row.get(13)?,
        updated_at: row.get(14)?,
    })
}
/// What annotation_add may store; a blank note is none.
fn checked(mut new: AnnotationAddArgs) -> Result<AnnotationAddArgs, AppError> {
    validate_id(&new.book_id)?;
    check_anchor(&new.anchor)?;
    if new.quote.trim().is_empty() || units(&new.quote) > QUOTE_MAX {
        return Err(invalid("quote", "Expected 1 to 4000 UTF-16 units of text"));
    }
    for (field, text) in [("prefix", &new.prefix), ("suffix", &new.suffix)] {
        if units(text) > CONTEXT_MAX {
            return Err(invalid(field, "Maximum 64 UTF-16 units"));
        }
    }
    if new
        .created_at
        .is_some_and(|at| at.unsigned_abs() > SAFE_INTEGER)
    {
        return Err(invalid("createdAt", "Expected a safe integer"));
    }
    new.note = note(new.note)?;
    Ok(new)
}
fn insert(c: &Connection, new: AnnotationAddArgs) -> Result<Annotation, AppError> {
    let updated_at = now();
    let created_at = new.created_at.unwrap_or(updated_at);
    let (id, at) = (&new.book_id, &new.anchor);
    c.execute(
        "INSERT INTO annotations(book_id,section_index,start_char,end_char,cfi,progress,chapter_title,quote,prefix,suffix,color,note,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
        params![id, at.section_index, at.start_char as i64, at.end_char as i64, at.cfi, at.progress, at.chapter_title, new.quote, new.prefix, new.suffix, color_name(new.color), new.note, created_at, updated_at],
    )
    .map_err(db_error)?;
    Ok(Annotation {
        id: c.last_insert_rowid().to_string(),
        book_id: new.book_id,
        anchor: new.anchor,
        quote: new.quote,
        prefix: new.prefix,
        suffix: new.suffix,
        color: new.color,
        note: new.note,
        created_at,
        updated_at,
    })
}
/// The row as it is, if it is still the one that was read.
fn expect(c: &Connection, row: i64, id: &str, updated_at: i64) -> Result<Annotation, AppError> {
    let annotation = c
        .query_row(
            &format!("SELECT {COLUMNS} FROM annotations a WHERE a.id=?1"),
            [row],
            read,
        )
        .optional()
        .map_err(db_error)?
        .ok_or_else(|| gone(id))?;
    if annotation.updated_at != updated_at {
        return Err(AppError::new(
            ErrorCode::AnnotationChanged,
            "Annotation was changed since it was read",
        )
        .with_details(serde_json::json!({"annotation":annotation})));
    }
    Ok(annotation)
}
impl Database {
    /// A write that is on the disk when it returns. The connection runs with synchronous=NORMAL,
    /// where a power cut can undo the last commits: fine for positions and statistics, which come
    /// back by reading on, but not for what the user wrote.
    fn write_through<T>(
        &self,
        write: impl FnOnce(&mut Connection) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        self.with(|c| {
            // SQLite refuses to change this inside a transaction.
            c.pragma_update(None, "synchronous", "FULL")
                .map_err(db_error)?;
            let result = write(c);
            // A failure here only leaves later writes slower, and this one is already decided.
            if let Err(e) = c.pragma_update(None, "synchronous", "NORMAL") {
                log::warn!("synchronous=NORMAL: {e}");
            }
            result
        })
    }
    /// Those of one book, or of all books. Works without the book file: notes outlive it.
    pub fn annotations_list(&self, book: Option<&str>) -> Result<AnnotationsListResult, AppError> {
        if let Some(id) = book {
            validate_id(id)?;
        }
        self.with(|c| {
            let mut only = "";
            if let Some(id) = book {
                super::repo::get(c, self, id)?;
                only = "WHERE a.book_id=?1";
            }
            let mut statement = c
                .prepare(&format!(
                    "SELECT {COLUMNS},b.title,b.author FROM annotations a JOIN books b ON b.id=a.book_id {only} ORDER BY b.last_opened_at DESC,b.added_at DESC,b.id,a.section_index,a.start_char,a.end_char,a.id"
                ))
                .map_err(db_error)?;
            let mut rows = statement
                .query(rusqlite::params_from_iter(book))
                .map_err(db_error)?;
            let mut list = AnnotationsListResult {
                annotations: Vec::new(),
                books: Vec::new(),
            };
            while let Some(row) = rows.next().map_err(db_error)? {
                let annotation = read(row).map_err(db_error)?;
                if list
                    .books
                    .last()
                    .is_none_or(|b| b.book_id != annotation.book_id)
                {
                    list.books.push(AnnotatedBook {
                        book_id: annotation.book_id.clone(),
                        title: row.get(COLUMN_COUNT).map_err(db_error)?,
                        author: row.get(COLUMN_COUNT + 1).map_err(db_error)?,
                    });
                }
                list.annotations.push(annotation);
            }
            Ok(list)
        })
    }
    pub fn annotation_add(&self, new: AnnotationAddArgs) -> Result<Annotation, AppError> {
        let new = checked(new)?;
        self.write_through(|c| {
            super::repo::get(c, self, &new.book_id)?;
            insert(c, new)
        })
    }
    /// Highlights in place of others, all of them or none: what a reader wrote on the old ones is
    /// at no time only in the memory of the app.
    pub fn annotations_replace(
        &self,
        add: Vec<AnnotationAddArgs>,
        remove: &[AnnotationVersion],
    ) -> Result<Vec<Annotation>, AppError> {
        for (field, length, least) in [("add", add.len(), 1), ("remove", remove.len(), 0)] {
            if !(least..=REPLACE_MAX).contains(&length) {
                return Err(invalid(field, "Expected at most 10000 annotations"));
            }
        }
        let add = add
            .into_iter()
            .map(checked)
            .collect::<Result<Vec<_>, _>>()?;
        let book = add[0].book_id.clone();
        if add.iter().any(|new| new.book_id != book) {
            return Err(invalid("add", "Expected annotations of one book"));
        }
        let remove = remove
            .iter()
            .map(|old| Ok((rowid(&old.id)?, old)))
            .collect::<Result<Vec<_>, AppError>>()?;
        self.write_through(|c| {
            let tx = c.transaction().map_err(db_error)?;
            super::repo::get(&tx, self, &book)?;
            for (row, old) in remove {
                if expect(&tx, row, &old.id, old.expected_updated_at)?.book_id != book {
                    return Err(invalid("remove", "Expected annotations of the same book"));
                }
                tx.execute("DELETE FROM annotations WHERE id=?1", [row])
                    .map_err(db_error)?;
            }
            let added = add
                .into_iter()
                .map(|new| insert(&tx, new))
                .collect::<Result<_, _>>()?;
            tx.commit().map_err(db_error)?;
            Ok(added)
        })
    }
    pub fn annotation_update(
        &self,
        id: &str,
        expected_updated_at: i64,
        change: &serde_json::Value,
    ) -> Result<Annotation, AppError> {
        let row = rowid(id)?;
        let change = patch(change)?;
        self.write_through(|c| {
            let tx = c.transaction().map_err(db_error)?;
            let mut annotation = expect(&tx, row, id, expected_updated_at)?;
            // Always later than before, also within one millisecond or after the clock was set back:
            // equal times would let a stale write through.
            annotation.updated_at = now().max(annotation.updated_at + 1);
            if let Some(color) = change.color {
                annotation.color = color;
            }
            if let Some(note) = change.note {
                annotation.note = note;
            }
            if let Some(anchor) = change.anchor {
                annotation.anchor = anchor;
            }
            let at = &annotation.anchor;
            tx.execute(
                "UPDATE annotations SET section_index=?2,start_char=?3,end_char=?4,cfi=?5,progress=?6,chapter_title=?7,color=?8,note=?9,updated_at=?10 WHERE id=?1",
                params![row, at.section_index, at.start_char as i64, at.end_char as i64, at.cfi, at.progress, at.chapter_title, color_name(annotation.color), annotation.note, annotation.updated_at],
            )
            .map_err(db_error)?;
            tx.commit().map_err(db_error)?;
            Ok(annotation)
        })
    }
    pub fn annotation_remove(&self, id: &str) -> Result<(), AppError> {
        let row = rowid(id)?;
        self.write_through(|c| {
            match c
                .execute("DELETE FROM annotations WHERE id=?1", [row])
                .map_err(db_error)?
            {
                0 => Err(gone(id)),
                _ => Ok(()),
            }
        })
    }
    /// For the books that have any, in the order asked for.
    pub fn annotations_count(&self, ids: &[String]) -> Result<Vec<AnnotationCount>, AppError> {
        if ids.is_empty() || ids.len() > 10_000 {
            return Err(invalid("bookIds", "Expected 1..10000 ids"));
        }
        for id in ids {
            validate_id(id)?;
        }
        self.with(|c| {
            let mut statement = c
                .prepare("SELECT count(*),count(note) FROM annotations WHERE book_id=?1")
                .map_err(db_error)?;
            let mut seen = std::collections::HashSet::new();
            let mut counts = Vec::new();
            for id in ids.iter().filter(|id| seen.insert(*id)) {
                let count = statement
                    .query_row([id], |r| {
                        Ok(AnnotationCount {
                            book_id: id.clone(),
                            highlights: r.get(0)?,
                            notes: r.get(1)?,
                        })
                    })
                    .map_err(db_error)?;
                if count.highlights > 0 {
                    counts.push(count);
                }
            }
            Ok(counts)
        })
    }
}

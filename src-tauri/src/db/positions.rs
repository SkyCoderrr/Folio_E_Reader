use super::*;
use rusqlite::{OptionalExtension, params};

pub fn validate(value: &serde_json::Value) -> Result<Locator, AppError> {
    for key in [
        "sectionIndex",
        "cfi",
        "charOffset",
        "globalCharOffset",
        "progress",
        "snippet",
    ] {
        if value.get(key).is_none() {
            return Err(invalid("locator", "Every Locator key is required"));
        }
    }
    let locator: Locator = serde_json::from_value(value.clone())
        .map_err(|_| invalid("locator", "Invalid Locator shape"))?;
    validate_locator(&locator)?;
    Ok(locator)
}
fn validate_locator(locator: &Locator) -> Result<(), AppError> {
    if locator.char_offset > SAFE_INTEGER
        || locator.global_char_offset.is_some_and(|v| v > SAFE_INTEGER)
        || !locator.progress.is_finite()
        || !(0.0..=1.0).contains(&locator.progress)
        || locator.snippet.chars().count() > 200
        || locator
            .cfi
            .as_ref()
            .is_some_and(|c| c.chars().count() > 4096)
    {
        return Err(invalid("locator", "Locator exceeds contract bounds"));
    }
    Ok(())
}
/// Whether the reader went elsewhere. Opening a book saves the position again as laid out now,
/// which can start up to a page before the stored one (page snapping) or a line after it.
pub(crate) fn moved(from: &Locator, to: &Locator) -> bool {
    const LINE: u64 = 100;
    const PAGE: u64 = 4096;
    let (from, to) = match (from.global_char_offset, to.global_char_offset) {
        (Some(from), Some(to)) => (from, to),
        _ if from.section_index != to.section_index => return true,
        _ => (from.char_offset, to.char_offset),
    };
    to > from + LINE || from > to + PAGE
}
/// What a save does to finished_at: Some(true) sets it if null, Some(false) clears it.
fn finished_change(before: Option<&Locator>, now: &Locator) -> Option<bool> {
    const FINISHED: f64 = 0.995;
    const READING: f64 = 0.95;
    if now.progress >= FINISHED {
        // Only on arrival, so a book marked as not finished stays so while resting at the end.
        before
            .is_none_or(|before| before.progress < FINISHED)
            .then_some(true)
    } else {
        (now.progress < READING && before.is_some_and(|before| moved(before, now))).then_some(false)
    }
}
impl Database {
    pub fn position_get(&self, id: &str) -> Result<Option<Locator>, AppError> {
        validate_id(id)?;
        self.with(|c| {
            super::repo::get(c, self, id)?;
            read(c, id)
        })
    }
    pub fn position_save(&self, id: &str, value: serde_json::Value) -> Result<(), AppError> {
        validate_id(id)?;
        let locator = validate(&value)?;
        self.with(|c| {
            let tx = c.transaction().map_err(db_error)?;
            super::repo::get(&tx, self, id)?;
            // An unreadable old position must not block saving a good one.
            let before = read(&tx, id).unwrap_or_default();
            let now = now();
            tx.execute("INSERT INTO positions VALUES (?1,?2,?3) ON CONFLICT(book_id) DO UPDATE SET locator_json=excluded.locator_json, updated_at=excluded.updated_at",
                params![id, serde_json::to_string(&locator).map_err(db_error)?, now]).map_err(db_error)?;
            tx.execute("UPDATE books SET progress=?2, finished_at=CASE ?4 WHEN 1 THEN coalesce(finished_at,?3) WHEN 0 THEN NULL ELSE finished_at END WHERE id=?1", params![id,locator.progress,now,finished_change(before.as_ref(), &locator)]).map_err(db_error)?;
            tx.commit().map_err(db_error)
        })
    }
}
pub(super) fn read(c: &Connection, id: &str) -> Result<Option<Locator>, AppError> {
    let value: Option<String> = c
        .query_row(
            "SELECT locator_json FROM positions WHERE book_id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()
        .map_err(db_error)?;
    value
        .map(|s| {
            let value = serde_json::from_str(&s).map_err(db_error)?;
            validate(&value).map_err(db_error)
        })
        .transpose()
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "0123456789abcdef0123456789abcdef";

    fn at(section_index: u32, char_offset: u64, global: Option<u64>, progress: f64) -> Locator {
        Locator {
            section_index,
            cfi: None,
            char_offset,
            global_char_offset: global,
            progress,
            snippet: String::new(),
        }
    }

    #[test]
    fn reopening_is_not_a_move_but_reading_on_is() {
        let epub = |section, offset| at(section, offset, None, 0.3);
        assert!(!moved(&epub(2, 5000), &epub(2, 5000)));
        assert!(!moved(&epub(2, 5000), &epub(2, 5100)));
        assert!(!moved(&epub(2, 5000), &epub(2, 1000)));
        assert!(moved(&epub(2, 5000), &epub(2, 5101)));
        assert!(moved(&epub(2, 5000), &epub(2, 900)));
        assert!(moved(&epub(2, 5000), &epub(3, 5000)));
        // TXT compares over the whole text, so a new chapter split is not a move.
        assert!(!moved(
            &at(2, 5000, Some(9000), 0.3),
            &at(0, 9000, Some(9000), 0.3)
        ));
    }

    #[test]
    fn finished_changes_on_arrival_and_on_reading_again() {
        let at = |offset, progress| at(0, offset, None, progress);
        let change = |before: Locator, now: Locator| finished_change(Some(&before), &now);
        assert_eq!(finished_change(None, &at(0, 1.0)), Some(true));
        assert_eq!(finished_change(None, &at(0, 0.0)), None);
        assert_eq!(change(at(9000, 0.99), at(9900, 0.995)), Some(true));
        assert_eq!(change(at(9900, 0.995), at(9950, 1.0)), None);
        assert_eq!(change(at(9900, 1.0), at(9500, 0.96)), None);
        assert_eq!(change(at(9900, 1.0), at(500, 0.05)), Some(false));
        assert_eq!(change(at(3000, 0.3), at(3010, 0.3)), None);
        assert_eq!(change(at(3000, 0.3), at(4000, 0.4)), Some(false));
    }

    #[test]
    fn saved_position_and_book_open_survive_reopening_the_test_profile() {
        let root =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.test-profile/fb2-positions");
        std::fs::create_dir_all(&root).unwrap();
        let tmp = tempfile::tempdir_in(root).unwrap();
        let profile = Profile::resolve(Some(tmp.path().join("profile").into_os_string()), || {
            panic!("must not access real profile")
        })
        .unwrap();
        let library = profile.root.join("library");
        std::fs::create_dir_all(&library).unwrap();
        std::fs::write(library.join(format!("{ID}.txt")), "fixture").unwrap();
        let expected = serde_json::json!({
            "sectionIndex": 2, "cfi": null, "charOffset": 123,
            "globalCharOffset": 1234, "progress": 0.3, "snippet": "saved text"
        });
        {
            let db = Database::open(profile.clone(), library.clone());
            db.with(|c| {
                c.execute("INSERT INTO books(id,format,title,file_name,file_rel_path,file_size,added_at) VALUES (?1,'txt','Fixture','fixture.txt',?2,7,0)", params![ID, format!("{ID}.txt")]).map_err(db_error)?;
                Ok(())
            }).unwrap();
            db.position_save(ID, expected.clone()).unwrap();
        }
        let db = Database::open(profile, library);
        assert_eq!(
            serde_json::to_value(db.position_get(ID).unwrap()).unwrap(),
            expected
        );
        let opened = db.open_book(ID).unwrap();
        assert_eq!(serde_json::to_value(opened.locator).unwrap(), expected);
        assert_eq!(opened.book.progress, 0.3);
    }
}

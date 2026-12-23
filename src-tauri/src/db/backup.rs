//! Copies of library.db beside it, made with SQLite's backup API: one a day, and one before each
//! migration. contract/file-layout.md says how to put one back.
use super::db_error;
use crate::{contract::AppError, storage};
use chrono::NaiveDate;
use rusqlite::{
    Connection, OpenFlags,
    backup::{Backup, StepResult},
};
use std::path::{Path, PathBuf};

/// How many of each kind are kept.
const KEEP: usize = 3;

/// The copy of `today`, unless it is there already. It reads through a connection of its own, so
/// no command waits for it. A damaged library gets no copy, and its earlier ones stay. Nor does
/// one without books: it may have taken the place of a library that was lost.
pub(crate) fn daily(database: &Path, today: NaiveDate) -> Result<(), AppError> {
    let copy = beside(database, &format!("bak-{today}"));
    if copy.try_exists().map_err(db_error)? {
        return Ok(());
    }
    let source = Connection::open_with_flags(database, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(db_error)?;
    let books: bool = source
        .query_row("SELECT EXISTS(SELECT 1 FROM books)", [], |r| r.get(0))
        .map_err(db_error)?;
    if !books {
        return Ok(());
    }
    publish(database, &copy, |target| {
        fill(&source, target)?;
        check(target)
    })?;
    storage::keep_newest(database, KEEP, |rest| {
        let day: NaiveDate = rest.strip_prefix("bak-")?.parse().ok()?;
        // A day to come is from a time when the clock was wrong. Counted as the oldest, or it
        // would take the place of every later copy.
        Some((day <= today, day))
    });
    log::info!("library copied to {}", copy.display());
    Ok(())
}
/// The library as version `old` left it. Not checked: a copy of a damaged one is better than none.
pub(super) fn before_migration(
    source: &Connection,
    database: &Path,
    old: i64,
) -> Result<(), AppError> {
    let copy = storage::free_name(database, &format!("bak-v{old}")).map_err(db_error)?;
    publish(database, &copy, |target| fill(source, target))
}
/// For a library that has been migrated. While that fails, every start adds a copy, and none of
/// them may push out an earlier one.
pub(super) fn drop_old_migrations(database: &Path) {
    storage::keep_newest(database, KEEP, |rest| {
        let (version, stamp) = rest.strip_prefix("bak-v")?.split_once('-')?;
        version.parse::<u32>().ok()?;
        stamp.parse::<i64>().ok()
    });
}
fn beside(database: &Path, end: &str) -> PathBuf {
    let name = database.file_name().unwrap_or_default().to_string_lossy();
    database.with_file_name(format!("{name}.{end}"))
}
/// Gives a copy its name only once it is complete, so that a full disk leaves no half of one.
fn publish(
    database: &Path,
    copy: &Path,
    fill: impl FnOnce(&mut Connection) -> Result<(), AppError>,
) -> Result<(), AppError> {
    // Also what a run that was stopped halfway left: SQLite would take it for a database.
    let clear = || {
        [
            "copy.tmp",
            "copy.tmp-journal",
            "copy.tmp-wal",
            "copy.tmp-shm",
        ]
        .iter()
        .try_for_each(|end| match std::fs::remove_file(beside(database, end)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(db_error(e)),
            _ => Ok(()),
        })
    };
    clear()?;
    let temporary = beside(database, "copy.tmp");
    let made = Connection::open(&temporary)
        .map_err(db_error)
        .and_then(|mut target| {
            fill(&mut target)?;
            target.close().map_err(|(_, e)| db_error(e))
        })
        .and_then(|_| storage::rename_new(&temporary, copy).map_err(db_error));
    if made.is_err() {
        let _ = clear();
    }
    made
}
/// All pages in one step. In WAL mode that holds up no writer, and no writer makes it start again.
fn fill(source: &Connection, target: &mut Connection) -> Result<(), AppError> {
    let step = Backup::new(source, target)
        .and_then(|backup| backup.step(-1))
        .map_err(db_error)?;
    match step {
        StepResult::Done => Ok(()),
        _ => Err(db_error("The library is locked")),
    }
}
fn check(copy: &Connection) -> Result<(), AppError> {
    let found: String = copy
        .query_row("PRAGMA quick_check(1)", [], |r| r.get(0))
        .map_err(db_error)?;
    if found == "ok" {
        Ok(())
    } else {
        Err(db_error(format!("The library is damaged: {found}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        db::{Database, NewBook},
        profile::Profile,
    };
    use std::fs;

    const ID: &str = "0123456789abcdef0123456789abcdef";

    fn day(text: &str) -> NaiveDate {
        text.parse().unwrap()
    }
    /// An open library with one book and a place in it.
    fn library() -> (tempfile::TempDir, Database) {
        let temp = tempfile::tempdir().unwrap();
        let profile = Profile::resolve(Some(temp.path().join("profile").into_os_string()), || {
            panic!("real profile")
        })
        .unwrap();
        let db = Database::open(profile.clone(), profile.root.join("library"));
        add(&db);
        (temp, db)
    }
    fn add(db: &Database) {
        db.insert(&NewBook {
            id: ID.into(),
            format: "txt".into(),
            title: "Kept".into(),
            author: None,
            language: None,
            file_name: "kept.txt".into(),
            file_size: 4,
            cover: false,
            metadata: serde_json::json!({}),
        })
        .unwrap();
        save(db, 0.4).unwrap();
    }
    fn save(db: &Database, progress: f64) -> Result<(), AppError> {
        db.position_save(ID, serde_json::json!({"sectionIndex":0,"cfi":null,"charOffset":7,"globalCharOffset":7,"progress":progress,"snippet":"here"}))
    }
    /// The files beside the database that belong to a copy, by what follows its name.
    fn copies(database: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(database.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter_map(|name| Some(name.strip_prefix("library.db.")?.to_owned()))
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_day_gets_one_copy_which_can_take_the_place_of_the_library() {
        let (_temp, db) = library();
        let database = db.profile.database.clone();
        daily(&database, day("2026-12-23")).unwrap();
        assert_eq!(copies(&database), ["bak-2026-12-23"]);
        save(&db, 0.8).unwrap();
        daily(&database, day("2026-12-23")).unwrap();
        // As file-layout.md tells the user to do it.
        let (profile, root) = (db.profile.clone(), db.library_dir());
        drop(db);
        for end in ["", "-wal", "-shm"] {
            let _ = fs::remove_file(profile.root.join(format!("library.db{end}")));
        }
        fs::copy(profile.root.join("library.db.bak-2026-12-23"), &database).unwrap();
        let db = Database::open(profile, root);
        assert_eq!(db.get(ID).unwrap().title, "Kept");
        assert_eq!(db.position_get(ID).unwrap().unwrap().progress, 0.4);
    }
    #[test]
    fn the_last_three_days_stay_and_files_of_other_names_are_left_alone() {
        let (_temp, db) = library();
        let database = &db.profile.database;
        for end in ["bak-v3", "bak-v3-17", "bak-mine", "bak-2099-01-01"] {
            fs::write(beside(database, end), "not ours to delete").unwrap();
        }
        for today in ["2026-12-20", "2026-12-21", "2026-12-23", "2027-01-02"] {
            daily(database, day(today)).unwrap();
        }
        assert_eq!(
            copies(database),
            [
                "bak-2026-12-21",
                "bak-2026-12-23",
                "bak-2027-01-02",
                "bak-mine",
                "bak-v3",
                "bak-v3-17"
            ]
        );
    }
    #[test]
    fn a_damaged_or_emptied_library_replaces_no_copy() {
        let (_temp, db) = library();
        let (profile, root) = (db.profile.clone(), db.library_dir());
        let database = &profile.database;
        let good = ["2026-12-18", "2026-12-19", "2026-12-20"];
        for today in good {
            daily(database, day(today)).unwrap();
        }
        let kept = good.map(|day| format!("bak-{day}"));
        let page: u64 = db
            .with(|c| {
                c.query_row(
                    "SELECT rootpage FROM sqlite_schema WHERE name='bookmarks'",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .map_err(db_error)
            })
            .unwrap() as u64;
        drop(db);
        let mut bytes = fs::read(database).unwrap();
        let start = (page as usize - 1) * 4096;
        bytes[start..start + 4096].fill(0xff);
        fs::write(database, bytes).unwrap();
        // Everything but the bookmarks still works, so nobody else would notice.
        let db = Database::open(profile.clone(), root.clone());
        assert_eq!(db.get(ID).unwrap().title, "Kept");
        let error = daily(database, day("2026-12-21")).unwrap_err();
        assert!(error.message.contains("damaged"), "{error}");
        assert_eq!(copies(database), kept);
        drop(db);
        fs::write(database, "not a database at all").unwrap();
        daily(database, day("2026-12-21")).unwrap_err();
        fs::remove_file(database).unwrap();
        let db = Database::open(profile.clone(), root);
        db.available().unwrap();
        daily(database, day("2026-12-21")).unwrap();
        assert_eq!(copies(database), kept);
    }
    #[test]
    fn a_full_disk_or_a_locked_file_leaves_the_earlier_copies_and_no_half_one() {
        let (_temp, db) = library();
        let database = &db.profile.database;
        daily(database, day("2026-12-20")).unwrap();
        let source = Connection::open(database).unwrap();
        // SQLite reports the same as when the disk has no room for the third page.
        let error = publish(database, &beside(database, "bak-2026-12-21"), |target| {
            target
                .query_row("PRAGMA max_page_count=2", [], |_| Ok(()))
                .map_err(db_error)?;
            fill(&source, target)
        })
        .unwrap_err();
        assert!(error.message.contains("full"), "{error}");
        assert_eq!(copies(database), ["bak-2026-12-20"]);
        // Something else holds the name that a copy is made under.
        fs::create_dir(beside(database, "copy.tmp")).unwrap();
        daily(database, day("2026-12-21")).unwrap_err();
        assert_eq!(copies(database), ["bak-2026-12-20", "copy.tmp"]);
        fs::remove_dir(beside(database, "copy.tmp")).unwrap();
        // What a run that was stopped halfway left is no obstacle.
        for end in ["copy.tmp", "copy.tmp-journal"] {
            fs::write(beside(database, end), "half").unwrap();
        }
        daily(database, day("2026-12-21")).unwrap();
        assert_eq!(copies(database), ["bak-2026-12-20", "bak-2026-12-21"]);
    }
    #[cfg(windows)]
    #[test]
    fn an_old_copy_that_is_in_use_goes_another_day() {
        use std::os::windows::fs::OpenOptionsExt;
        let (_temp, db) = library();
        let database = &db.profile.database;
        daily(database, day("2026-12-20")).unwrap();
        let held = fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(beside(database, "bak-2026-12-20"))
            .unwrap();
        for today in ["2026-12-21", "2026-12-22", "2026-12-23"] {
            daily(database, day(today)).unwrap();
        }
        assert_eq!(copies(database).len(), 4);
        drop(held);
        daily(database, day("2026-12-24")).unwrap();
        assert_eq!(
            copies(database),
            ["bak-2026-12-22", "bak-2026-12-23", "bak-2026-12-24"]
        );
    }
    #[test]
    fn saving_and_copying_do_not_wait_for_each_other() {
        let (_temp, db) = library();
        let database = &db.profile.database;
        // A write that is not over yet is left out of the copy.
        db.with(|c| {
            let write = c.transaction().map_err(db_error)?;
            write
                .execute("UPDATE books SET title='Half written'", [])
                .map_err(db_error)?;
            daily(database, day("2026-12-23"))?;
            write.commit().map_err(db_error)
        })
        .unwrap();
        let copy = Connection::open(beside(database, "bak-2026-12-23")).unwrap();
        let title: String = copy
            .query_row("SELECT title FROM books", [], |r| r.get(0))
            .unwrap();
        assert_eq!(title, "Kept");
        // A copy that is not over yet holds up no write.
        let source = Connection::open(database).unwrap();
        source.execute_batch("BEGIN; SELECT * FROM books;").unwrap();
        save(&db, 0.9).unwrap();
    }
}

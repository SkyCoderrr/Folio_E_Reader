use e_reader_lib::{
    contract::*,
    db::{Database, NewBook, db_error},
    profile::Profile,
};
use rusqlite::Connection;
use serde_json::json;
use std::fs;
const ID: &str = "0123456789abcdef0123456789abcdef";
fn profile() -> (tempfile::TempDir, Profile) {
    let temp = tempfile::tempdir().unwrap();
    let p = Profile::resolve(Some(temp.path().join("profile").into_os_string()), || {
        panic!("real profile")
    })
    .unwrap();
    (temp, p)
}
fn database() -> (tempfile::TempDir, Database) {
    let (temp, p) = profile();
    let library = p.default_library(|| panic!("Documents")).unwrap();
    (temp, Database::open(p, library))
}
fn book(db: &Database) -> BookRecord {
    fs::create_dir_all(db.library_dir()).unwrap();
    fs::write(db.library_dir().join(format!("{ID}.txt")), "test").unwrap();
    db.insert(&NewBook {
        id: ID.into(),
        format: "txt".into(),
        title: "Title".into(),
        author: None,
        language: None,
        file_name: "original.txt".into(),
        file_size: 4,
        cover: false,
        metadata: json!({"ownFiles":[db.library_dir().join(format!("{ID}.txt"))]}),
    })
    .unwrap()
}
fn locator(progress: f64) -> serde_json::Value {
    json!({"sectionIndex":2,"cfi":null,"charOffset":12,"globalCharOffset":null,"progress":progress,"snippet":"中文😀"})
}
/// The copies made before a migration from `version`, oldest first.
fn migration_copies(p: &Profile, version: i64) -> Vec<std::path::PathBuf> {
    let mut copies: Vec<_> = fs::read_dir(&p.root)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|path| {
            let name = path.file_name().unwrap().to_string_lossy();
            name.starts_with(&format!("library.db.bak-v{version}-"))
        })
        .collect();
    copies.sort();
    copies
}
#[test]
fn schema_is_exact_contract_snapshot_and_strict_with_pragmas() {
    let (_temp, db) = database();
    db.with(|c| {
        let expected = Connection::open_in_memory().unwrap();
        expected
            .execute_batch(include_str!("../../contract/db-schema.sql"))
            .unwrap();
        let schema = |c: &Connection| {
            c.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name")
                .unwrap()
                .query_map([], |r| r.get::<_, String>(0))
                .unwrap()
                .map(|sql| sql.unwrap().replace("\r\n", "\n"))
                .collect::<Vec<_>>()
        };
        assert_eq!(schema(c), schema(&expected));
        assert_eq!(
            c.query_row(
                "SELECT count(*) FROM pragma_table_list WHERE strict=1",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            8
        );
        for (pragma, value) in [
            ("foreign_keys", 1),
            ("synchronous", 1),
            ("busy_timeout", 5000),
            ("user_version", 5),
        ] {
            assert_eq!(
                c.pragma_query_value(None, pragma, |r| r.get::<_, i64>(0))
                    .unwrap(),
                value
            );
        }
        assert_eq!(
            c.pragma_query_value(None, "journal_mode", |r| r.get::<_, String>(0))
                .unwrap(),
            "wal"
        );
        Ok(())
    })
    .unwrap();
}
#[test]
fn older_database_backup_includes_committed_wal_and_is_preserved() {
    let (_temp, p) = profile();
    let source = Connection::open(&p.database).unwrap();
    source.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE sentinel(value TEXT); INSERT INTO sentinel VALUES ('WAL data');").unwrap();
    let db = Database::open(p.clone(), p.root.join("library"));
    db.available().unwrap();
    let backup = migration_copies(&p, 0).remove(0);
    let bytes = fs::read(&backup).unwrap();
    let saved = Connection::open(&backup).unwrap();
    assert_eq!(
        saved
            .query_row("SELECT value FROM sentinel", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "WAL data"
    );
    assert_eq!(
        saved
            .pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    drop(saved);
    drop(db);
    drop(source);
    Database::open(p.clone(), p.root.join("library"))
        .available()
        .unwrap();
    assert_eq!(bytes, fs::read(&backup).unwrap());
    assert_eq!(migration_copies(&p, 0), [backup]);
}
#[test]
fn every_migration_gets_a_copy_of_its_own_and_the_last_three_stay() {
    let (_temp, p) = profile();
    let library = p.default_library(|| panic!("Documents")).unwrap();
    // As earlier builds named it, and never replaced it.
    let first = p.root.join("library.db.bak-v3");
    fs::write(&first, "from the first upgrade").unwrap();
    let mut made = Vec::new();
    // Version 1 comes back with its library, is used for a while and is upgraded again.
    for title in ["one", "two", "three", "four"] {
        for end in ["", "-wal", "-shm"] {
            let _ = fs::remove_file(p.root.join(format!("library.db{end}")));
        }
        version_1(&p, &library);
        Connection::open(&p.database)
            .unwrap()
            .execute("UPDATE books SET title=?1", [title])
            .unwrap();
        Database::open(p.clone(), library.clone())
            .available()
            .unwrap();
        made.push(migration_copies(&p, 3).pop().unwrap());
    }
    assert_eq!(migration_copies(&p, 3), made[1..]);
    for (copy, title) in made[1..].iter().zip(["two", "three", "four"]) {
        let found: String = Connection::open(copy)
            .unwrap()
            .query_row("SELECT title FROM books", [], |r| r.get(0))
            .unwrap();
        assert_eq!(found, title);
    }
    assert_eq!(fs::read(first).unwrap(), b"from the first upgrade");
}
#[test]
fn a_library_that_cannot_be_copied_is_not_migrated() {
    let (_temp, p) = profile();
    let library = p.default_library(|| panic!("Documents")).unwrap();
    version_1(&p, &library);
    // The copy cannot be written there, as on a full disk.
    let blocked = p.root.join("library.db.copy.tmp");
    fs::create_dir(&blocked).unwrap();
    let before = fs::read(&p.database).unwrap();
    let db = Database::open(p.clone(), library.clone());
    assert_eq!(db.list().unwrap_err().code, ErrorCode::DbError);
    assert_eq!(fs::read(&p.database).unwrap(), before);
    assert!(migration_copies(&p, 3).is_empty());
    fs::remove_dir(blocked).unwrap();
    assert_eq!(Database::open(p, library).list().unwrap().len(), 1);
}
#[test]
fn migrations_that_fail_push_out_no_earlier_copy() {
    let (_temp, p) = profile();
    let good = p.root.join("library.db.bak-v0-1");
    fs::write(&good, "the last good one").unwrap();
    Connection::open(&p.database)
        .unwrap()
        .execute_batch("CREATE TABLE books(conflict TEXT)")
        .unwrap();
    for _ in 0..4 {
        assert!(
            Database::open(p.clone(), p.root.join("library"))
                .available()
                .is_err()
        );
    }
    assert!(good.exists());
}
#[test]
fn failed_migration_rolls_back_and_disables_only_database() {
    let (_temp, p) = profile();
    Connection::open(&p.database)
        .unwrap()
        .execute_batch("CREATE TABLE books(conflict TEXT)")
        .unwrap();
    let db = Database::open(p.clone(), p.root.join("library"));
    assert_eq!(db.list().unwrap_err().code, ErrorCode::DbError);
    let source = Connection::open(&p.database).unwrap();
    assert_eq!(
        source
            .pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    assert_eq!(
        source
            .query_row(
                "SELECT count(*) FROM sqlite_schema WHERE name='positions'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
        0
    );
    assert!(e_reader_lib::settings::load(&p, || panic!()).is_ok());
}
#[test]
fn newer_database_is_untouched_and_all_repositories_reject() {
    let (_temp, p) = profile();
    Connection::open(&p.database)
        .unwrap()
        .execute_batch("PRAGMA user_version=999; CREATE TABLE future(value TEXT)")
        .unwrap();
    let before = fs::read(&p.database).unwrap();
    let db = Database::open(p.clone(), p.root.join("library"));
    let errors = [
        db.available().unwrap_err(),
        db.list().unwrap_err(),
        db.get(ID).unwrap_err(),
        db.remove(&[ID.into()]).unwrap_err(),
        db.open_book(ID).unwrap_err(),
        db.position_get(ID).unwrap_err(),
        db.position_save(ID, locator(0.2), true).unwrap_err(),
        db.chapters_read_get(ID).unwrap_err(),
        db.chapter_mark_read(ID, "t:0").unwrap_err(),
        db.annotations_list(None).unwrap_err(),
        db.annotations_count(&[ID.into()]).unwrap_err(),
        db.annotation_remove("1").unwrap_err(),
    ];
    for e in errors {
        assert_eq!(e.code, ErrorCode::DbVersionUnsupported);
        assert_eq!(e.details, Some(json!({"found":999,"supported":5})));
    }
    assert_eq!(db.get("bad").unwrap_err().code, ErrorCode::InvalidArgument);
    assert_eq!(before, fs::read(&p.database).unwrap());
    assert!(!p.root.join("library.db-wal").exists());
    assert!(migration_copies(&p, 999).is_empty());
}
#[test]
fn crud_open_and_position_round_trip_survive_reopen() {
    let (_temp, db) = database();
    assert!(db.list().unwrap().is_empty());
    let original = book(&db);
    assert_eq!(db.get(ID).unwrap(), original);
    assert_eq!(db.position_get(ID).unwrap(), None);
    let opened = db.open_book(ID).unwrap();
    assert!(opened.book.last_opened_at.is_some());
    assert_eq!(opened.txt_prefs.unwrap().encoding, TxtEncoding::Auto);
    db.position_save(ID, locator(0.25), true).unwrap();
    let p = db.profile.clone();
    let library = db.library_dir();
    drop(db);
    let db = Database::open(p, library);
    assert_eq!(
        serde_json::to_value(db.position_get(ID).unwrap().unwrap()).unwrap(),
        locator(0.25)
    );
    assert_eq!(db.get(ID).unwrap().progress, 0.25);
    assert_eq!(db.list().unwrap().len(), 1);
}
#[test]
fn only_reading_on_to_the_end_finishes_a_book_and_no_place_takes_that_back() {
    let (_temp, db) = database();
    book(&db);
    let save = |progress: f64, read: bool| {
        db.position_save(ID, locator(progress), read).unwrap();
        db.get(ID).unwrap().finished_at
    };
    assert_eq!(db.open_book(ID).unwrap().book.finished_at, None);
    // Taken to the end, and back by themselves.
    assert_eq!(save(1.0, false), None);
    assert_eq!(save(0.9, false), None);
    assert_eq!(save(0.94, true), None);
    let finished = save(0.996, true);
    assert!(finished.is_some());
    std::thread::sleep(std::time::Duration::from_millis(5));
    for (progress, read) in [(1.0, true), (0.96, true), (0.1, false), (0.1, true)] {
        assert_eq!(save(progress, read), finished, "{progress} {read}");
    }
    let stats = db.stats_query("2026-11-10", "2026-11-10").unwrap();
    assert!(stats.books[0].finished);
    assert_eq!(save(1.0, true), finished, "the first time stays");
    // Marked as not finished: opening it at the end does not bring the mark back, reading there does.
    let unmarked = db.set_finished(ID, false, None).unwrap();
    assert_eq!((unmarked.finished_at, unmarked.progress), (None, 1.0));
    assert_eq!(db.open_book(ID).unwrap().book.finished_at, None);
    assert_eq!(save(1.0, false), None);
    assert!(save(1.0, true) > finished);
}
#[test]
fn a_finished_book_is_read_again_from_reading_on_until_its_end() {
    let (_temp, db) = database();
    book(&db);
    let again = || db.get(ID).unwrap().reading_again;
    let save = |progress: f64, read: bool| {
        std::thread::sleep(std::time::Duration::from_millis(3));
        db.position_save(ID, locator(progress), read).unwrap();
        again()
    };
    assert!(!save(0.5, true), "not finished yet");
    assert!(!save(1.0, true));
    assert!(!save(0.96, true), "a page back and forward at the end");
    assert!(!save(0.3, false), "a look at a highlight");
    assert!(save(0.31, true));
    assert!(db.list().unwrap()[0].reading_again);
    assert!(db.open_book(ID).unwrap().book.reading_again);
    assert!(save(0.97, true));
    assert!(!save(1.0, false), "at the end, however they came there");
    assert!(save(0.6, false), "back from there");
    assert!(!save(1.0, true));
    assert!(
        !save(0.3, false),
        "finished again, and only looked at since"
    );
    // By hand: what was read before the mark is no new reading. Undo brings both back.
    assert!(save(0.4, true));
    let finished = db.get(ID).unwrap().finished_at;
    let unmarked = db.set_finished(ID, false, None).unwrap();
    assert!(!unmarked.reading_again);
    assert!(db.set_finished(ID, true, finished).unwrap().reading_again);
    db.set_finished(ID, false, None).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(3));
    assert!(!db.set_finished(ID, true, None).unwrap().reading_again);
    assert!(save(0.41, true));
}
#[test]
fn a_mark_taken_back_returns_with_its_time() {
    let (_temp, db) = database();
    book(&db);
    let then = 1_600_000_000_000;
    let set = |finished, at| db.set_finished(ID, finished, at);
    assert_eq!(set(true, Some(then)).unwrap().finished_at, Some(then));
    assert_eq!(set(false, None).unwrap().finished_at, None);
    assert_eq!(set(true, Some(then)).unwrap().finished_at, Some(then));
    // Finished again meanwhile: that time stays.
    assert_eq!(set(true, Some(5)).unwrap().finished_at, Some(then));
    for (finished, at) in [(false, then), (true, i64::MAX)] {
        let error = set(finished, Some(at)).unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidArgument);
    }
    assert_eq!(db.get(ID).unwrap().finished_at, Some(then));
}
#[test]
fn a_book_marked_finished_before_its_first_opening_stays_finished() {
    let (_temp, db) = database();
    book(&db);
    let marked = db.set_finished(ID, true, None).unwrap().finished_at;
    db.open_book(ID).unwrap();
    db.position_save(ID, locator(0.0), false).unwrap();
    assert_eq!(db.get(ID).unwrap().finished_at, marked);
    assert_eq!(
        db.set_finished("00000000000000000000000000000000", true, None)
            .unwrap_err()
            .code,
        ErrorCode::BookNotFound
    );
    assert_eq!(
        db.set_finished("bad", true, None).unwrap_err().code,
        ErrorCode::InvalidArgument
    );
}
#[test]
fn batch_remove_cascades_all_tables() {
    let (_temp, db) = database();
    book(&db);
    db.open_book(ID).unwrap();
    db.position_save(ID, locator(1.0), true).unwrap();
    db.with(|c| {
        c.execute(
            "INSERT INTO bookmarks(book_id,locator_json,progress,created_at) VALUES (?1,'{}',0,0)",
            [ID],
        )
        .map_err(db_error)?;
        c.execute(
            "INSERT INTO sessions VALUES(1,?1,'2026-11-10',0,1,1,1,0,0)",
            [ID],
        )
        .map_err(db_error)?;
        Ok(())
    })
    .unwrap();
    let result = db
        .remove(&[
            ID.into(),
            ID.into(),
            "00000000000000000000000000000000".into(),
        ])
        .unwrap();
    assert_eq!(result.removed_ids, [ID]);
    assert!(result.file_errors.is_empty());
    assert!(!db.library_dir().join(format!("{ID}.txt")).exists());
    db.with(|c| {
        for table in ["books", "book_prefs", "positions", "bookmarks", "sessions"] {
            assert_eq!(
                c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                    .get::<_, i64>(0))
                    .unwrap(),
                0
            );
        }
        Ok(())
    })
    .unwrap();
}
#[test]
fn position_raw_required_keys_and_bounds() {
    let (_temp, db) = database();
    book(&db);
    for key in [
        "sectionIndex",
        "cfi",
        "charOffset",
        "globalCharOffset",
        "progress",
        "snippet",
    ] {
        let mut value = locator(0.5);
        value.as_object_mut().unwrap().remove(key);
        assert_eq!(
            db.position_save(ID, value, true).unwrap_err().code,
            ErrorCode::InvalidArgument
        );
    }
    for (key, value) in [
        ("charOffset", json!(9_007_199_254_740_992u64)),
        ("globalCharOffset", json!(-1)),
        ("progress", json!(1.01)),
        ("snippet", json!("😀".repeat(201))),
        ("cfi", json!("x".repeat(4097))),
    ] {
        let mut raw = locator(0.5);
        raw[key] = value;
        assert_eq!(
            db.position_save(ID, raw, true).unwrap_err().code,
            ErrorCode::InvalidArgument
        );
    }
    assert_eq!(db.get(ID).unwrap().progress, 0.0);
    assert!(db.position_get(ID).unwrap().is_none());
}
#[test]
fn invalid_persisted_paths_prevent_entire_removal_batch() {
    let (_temp, db) = database();
    book(&db);
    let outside = db.profile.root.join("original.txt");
    fs::write(&outside, "never delete").unwrap();
    db.with(|c| {
        c.execute(
            "UPDATE books SET file_rel_path='../original.txt' WHERE id=?1",
            [ID],
        )
        .map_err(db_error)?;
        Ok(())
    })
    .unwrap();
    assert_eq!(db.get(ID).unwrap_err().code, ErrorCode::DbError);
    assert_eq!(
        db.remove(&[ID.into()]).unwrap_err().code,
        ErrorCode::DbError
    );
    assert!(outside.exists());
    db.with(|c| {
        assert_eq!(
            c.query_row("SELECT count(*) FROM books", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
        Ok(())
    })
    .unwrap();
}
#[test]
fn invalid_persisted_locator_rolls_back_open_side_effects() {
    let (_temp, db) = database();
    book(&db);
    db.with(|c| {
        c.execute("INSERT INTO positions VALUES (?1,'{}',0)", [ID])
            .map_err(db_error)?;
        Ok(())
    })
    .unwrap();
    assert_eq!(db.open_book(ID).unwrap_err().code, ErrorCode::DbError);
    assert!(db.get(ID).unwrap().last_opened_at.is_none());
}
#[test]
fn missing_file_does_not_update_open_time_or_create_prefs() {
    let (_temp, db) = database();
    let b = book(&db);
    fs::remove_file(&b.file_path).unwrap();
    assert!(db.get(ID).unwrap().file_missing);
    assert_eq!(
        db.open_book(ID).unwrap_err().code,
        ErrorCode::BookFileMissing
    );
    assert!(db.get(ID).unwrap().last_opened_at.is_none());
    db.with(|c| {
        assert_eq!(
            c.query_row("SELECT count(*) FROM book_prefs", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        Ok(())
    })
    .unwrap();
}
#[test]
fn database_constraints_reject_non_object_json_and_unsafe_persisted_numbers() {
    let (_temp, db) = database();
    book(&db);
    db.with(|c| {
        assert!(
            c.execute("INSERT INTO positions VALUES (?1,'[]',0)", [ID])
                .is_err()
        );
        assert!(
            c.execute("UPDATE books SET meta_json='[]' WHERE id=?1", [ID])
                .is_err()
        );
        c.execute(
            "UPDATE books SET total_chars=9007199254740992 WHERE id=?1",
            [ID],
        )
        .map_err(db_error)?;
        Ok(())
    })
    .unwrap();
    assert_eq!(db.get(ID).unwrap_err().code, ErrorCode::DbError);
}
/// A profile as version 1 left it, with one book whose file is in `library`.
fn version_1(p: &Profile, library: &std::path::Path) -> std::path::PathBuf {
    let c = Connection::open(&p.database).unwrap();
    for sql in [
        include_str!("../src/db/001_initial.sql"),
        include_str!("../src/db/002_chapter_read.sql"),
        include_str!("../src/db/003_epub_section_chars.sql"),
    ] {
        c.execute_batch(sql).unwrap();
    }
    c.execute(
        "INSERT INTO books(id,format,title,file_name,file_rel_path,file_size,added_at,meta_json) VALUES (?1,'txt','Title','title.txt',?2,4,0,'{\"series\":\"Kept\"}')",
        [ID, &format!("{ID}.txt")],
    )
    .unwrap();
    fs::create_dir_all(library).unwrap();
    let file = library.join(format!("{ID}.txt"));
    fs::write(&file, "test").unwrap();
    file
}
#[test]
fn removing_a_book_of_version_1_deletes_the_file_that_version_1_made() {
    let (_temp, p) = profile();
    let library = p.default_library(|| panic!("Documents")).unwrap();
    let file = version_1(&p, &library);
    let neighbour = library.join("notes.txt");
    fs::write(&neighbour, "mine").unwrap();
    drop(Database::open(p.clone(), library.clone()));
    // Also when the upgrade was in an earlier run.
    let db = Database::open(p, library);
    let series: String = db
        .with(|c| {
            c.query_row("SELECT meta_json->>'$.series' FROM books", [], |r| r.get(0))
                .map_err(db_error)
        })
        .unwrap();
    assert_eq!(series, "Kept");
    let result = db.remove(&[ID.into()]).unwrap();
    assert!(result.kept_files.is_empty() && result.file_errors.is_empty());
    assert!(!file.exists() && neighbour.exists());
}
#[test]
fn a_library_that_is_away_during_the_upgrade_is_recorded_too() {
    let (temp, p) = profile();
    let library = p.default_library(|| panic!("Documents")).unwrap();
    let file = version_1(&p, &library);
    let away = temp.path().join("away");
    fs::rename(&library, &away).unwrap();
    let db = Database::open(p, library.clone());
    fs::rename(&away, &library).unwrap();
    assert!(db.remove(&[ID.into()]).unwrap().kept_files.is_empty());
    assert!(!file.exists());
}
#[test]
fn a_file_that_appears_after_the_upgrade_is_not_taken_for_folios() {
    let (_temp, p) = profile();
    let library = p.default_library(|| panic!("Documents")).unwrap();
    let file = version_1(&p, &library);
    fs::remove_file(&file).unwrap();
    let db = Database::open(p, library);
    fs::write(&file, "test").unwrap();
    assert_eq!(db.remove(&[ID.into()]).unwrap().kept_files.len(), 1);
    assert!(file.exists());
}
#[test]
fn books_of_the_current_schema_without_a_record_stay_unrecorded() {
    let (_temp, p) = profile();
    let library = p.default_library(|| panic!("Documents")).unwrap();
    let file = version_1(&p, &library);
    // Upgraded by an unreleased build, which may have taken over a file that it found.
    Connection::open(&p.database)
        .unwrap()
        .execute_batch(include_str!("../src/db/004_txt_encodings.sql"))
        .unwrap();
    let db = Database::open(p, library);
    assert_eq!(db.remove(&[ID.into()]).unwrap().kept_files.len(), 1);
    assert!(file.exists());
}

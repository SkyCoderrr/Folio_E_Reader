use e_reader_lib::{
    contract::*,
    db::{Database, NewBook, annotations},
    library_folder,
    profile::Profile,
    settings,
};
use rusqlite::{Connection, types::Value as Sql};
use serde_json::{Value, json};
use std::fs;

const ID: &str = "0123456789abcdef0123456789abcdef";
const OTHER: &str = "fedcba9876543210fedcba9876543210";

fn profile() -> (tempfile::TempDir, Profile) {
    let temp = tempfile::tempdir().unwrap();
    let profile = Profile::resolve(Some(temp.path().join("profile").into_os_string()), || {
        panic!("real profile")
    })
    .unwrap();
    (temp, profile)
}
fn book(db: &Database, id: &str, title: &str, text: &str) {
    fs::create_dir_all(db.library_dir()).unwrap();
    fs::write(db.library_dir().join(format!("{id}.txt")), text).unwrap();
    db.insert(&NewBook {
        id: id.into(),
        format: "txt".into(),
        title: title.into(),
        author: (id == ID).then(|| "吴承恩".into()),
        language: None,
        file_name: "book.txt".into(),
        file_size: text.len() as u64,
        cover: false,
        metadata: json!({}),
    })
    .unwrap();
}
fn database() -> (tempfile::TempDir, Database) {
    let (temp, p) = profile();
    let library = p.default_library(|| panic!("Documents")).unwrap();
    let db = Database::open(p, library);
    book(&db, ID, "西游记", "text");
    (temp, db)
}
fn place(section_index: u32, start_char: u64, length: u64) -> AnnotationAnchor {
    AnnotationAnchor {
        section_index,
        start_char,
        end_char: start_char + length,
        cfi: None,
        progress: 0.25,
        chapter_title: Some("第一回".into()),
    }
}
fn passage(book_id: &str, anchor: AnnotationAnchor) -> AnnotationAddArgs {
    AnnotationAddArgs {
        book_id: book_id.into(),
        anchor,
        quote: "灵根育孕源流出\n心性修持大道生 😀".into(),
        prefix: "第一回　".into(),
        suffix: "\n　　诗曰：".into(),
        color: AnnotationColor::Amber,
        note: Some("  开篇\n".into()),
        created_at: None,
    }
}
fn all(db: &Database) -> Vec<Annotation> {
    db.annotations_list(Some(ID)).unwrap().annotations
}
fn field(result: Result<Annotation, AppError>) -> String {
    let error = result.unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidArgument, "{error}");
    error.details.unwrap()["field"].as_str().unwrap().into()
}

#[test]
fn a_highlight_comes_back_exactly_after_a_restart_and_leaves_reading_alone() {
    let (_temp, db) = database();
    let mut new = passage(ID, place(3, 120, 17));
    new.anchor.cfi = Some("epubcfi(/6/8!/4/2/1:0)".into());
    let added = db.annotation_add(new.clone()).unwrap();
    assert_eq!(
        (&added.anchor, &added.quote, &added.note),
        (&new.anchor, &new.quote, &new.note)
    );
    assert_eq!((&added.prefix, &added.suffix), (&new.prefix, &new.suffix));
    assert_eq!(added.created_at, added.updated_at);
    assert!(db.position_get(ID).unwrap().is_none());
    let record = db.get(ID).unwrap();
    assert_eq!((record.progress, record.last_opened_at), (0.0, None));
    // A missing file does not hide what was written about it.
    fs::remove_file(&record.file_path).unwrap();
    let (profile, library) = (db.profile.clone(), db.library_dir());
    drop(db);
    let db = Database::open(profile, library);
    assert_eq!(all(&db), [added]);
}
#[test]
fn lists_follow_the_text_and_group_all_books_by_the_last_opened() {
    let (_temp, db) = database();
    book(&db, OTHER, "Emma", "other");
    for (id, at) in [
        (ID, place(2, 5, 9)),
        (OTHER, place(0, 1, 4)),
        (ID, place(0, 900, 4)),
        (ID, place(2, 5, 3)),
        (ID, place(0, 20, 4)),
    ] {
        db.annotation_add(passage(id, at)).unwrap();
    }
    db.open_book(ID).unwrap();
    let list = db.annotations_list(None).unwrap();
    let ids: Vec<_> = list.annotations.iter().map(|a| a.id.as_str()).collect();
    assert_eq!(ids, ["5", "3", "4", "1", "2"]);
    let books: Vec<_> = list
        .books
        .iter()
        .map(|b| (b.book_id.as_str(), b.title.as_str(), b.author.as_deref()))
        .collect();
    assert_eq!(
        books,
        [(ID, "西游记", Some("吴承恩")), (OTHER, "Emma", None)]
    );
    let one = db.annotations_list(Some(OTHER)).unwrap();
    assert_eq!((one.annotations.len(), one.books.len()), (1, 1));
    let nobody = "0".repeat(32);
    assert_eq!(
        db.annotations_list(Some(&nobody)).unwrap_err().code,
        ErrorCode::BookNotFound
    );
    assert_eq!(
        db.annotation_add(passage(&nobody, place(0, 0, 1)))
            .unwrap_err()
            .code,
        ErrorCode::BookNotFound
    );
}
#[test]
fn limits_count_utf16_units_and_nothing_over_them_is_stored() {
    let (_temp, db) = database();
    let good = || passage(ID, place(0, 0, 4));
    let with = |change: &dyn Fn(&mut AnnotationAddArgs)| {
        let mut new = good();
        change(&mut new);
        db.annotation_add(new)
    };
    // The largest of each, in the characters that take the most bytes.
    let full = with(&|a| {
        a.quote = "回".repeat(4000);
        a.prefix = "回".repeat(64);
        a.suffix = "😀".repeat(32);
        a.note = Some("回".repeat(20_000));
        a.created_at = Some(5);
    })
    .unwrap();
    assert_eq!(full.created_at, 5);
    assert_eq!(all(&db), [full]);
    assert_eq!(field(with(&|a| a.quote = "😀".repeat(2001))), "quote");
    assert_eq!(field(with(&|a| a.quote = " \n　".into())), "quote");
    assert_eq!(field(with(&|a| a.prefix = "😀".repeat(33))), "prefix");
    assert_eq!(field(with(&|a| a.suffix = "a".repeat(65))), "suffix");
    assert_eq!(field(with(&|a| a.note = Some("a".repeat(20_001)))), "note");
    assert_eq!(field(with(&|a| a.created_at = Some(i64::MIN))), "createdAt");
    assert_eq!(field(with(&|a| a.anchor.end_char = 0)), "anchor");
    assert_eq!(field(with(&|a| a.anchor.end_char = 1 << 60)), "anchor");
    assert_eq!(field(with(&|a| a.anchor.progress = f64::NAN)), "anchor");
    assert_eq!(field(with(&|a| a.anchor.progress = 1.01)), "anchor");
    assert_eq!(field(with(&|a| a.book_id = "bad".into())), "bookId");
    assert_eq!(all(&db).len(), 1);
    // The raw anchor: every key, no others.
    let raw = serde_json::to_value(good().anchor).unwrap();
    assert_eq!(annotations::anchor(&raw).unwrap(), good().anchor);
    for key in ["sectionIndex", "startChar", "cfi", "chapterTitle"] {
        let mut short = raw.clone();
        short.as_object_mut().unwrap().remove(key);
        assert!(annotations::anchor(&short).is_err(), "{key}");
    }
    let mut more = raw;
    more["snippet"] = json!("");
    assert!(annotations::anchor(&more).is_err());
    assert!(annotations::color(&json!("red")).is_err());
}
#[test]
fn a_blank_note_is_no_note() {
    let (_temp, db) = database();
    let mut new = passage(ID, place(0, 0, 4));
    new.note = Some(" 　\n".into());
    let plain = db.annotation_add(new).unwrap();
    assert_eq!(plain.note, None);
    let change = |to: &Annotation, note: Value| {
        db.annotation_update(&to.id, to.updated_at, &json!({"note":note}))
            .unwrap()
    };
    let noted = change(&plain, json!(" kept as typed "));
    assert_eq!(noted.note.as_deref(), Some(" kept as typed "));
    let blank = change(&noted, json!("  "));
    assert_eq!(blank.note, None);
    assert_eq!(change(&blank, Value::Null).note, None);
}
#[test]
fn a_change_touches_only_what_it_names_and_never_the_quote() {
    let (_temp, db) = database();
    let first = db.annotation_add(passage(ID, place(0, 0, 4))).unwrap();
    let blue = db
        .annotation_update(&first.id, first.updated_at, &json!({"color":"blue"}))
        .unwrap();
    assert_eq!(
        blue,
        Annotation {
            color: AnnotationColor::Blue,
            updated_at: blue.updated_at,
            ..first.clone()
        }
    );
    let anchor = place(7, 31, 17);
    let moved = db
        .annotation_update(&first.id, blue.updated_at, &json!({"anchor":anchor}))
        .unwrap();
    assert_eq!(
        moved,
        Annotation {
            anchor,
            updated_at: moved.updated_at,
            ..blue
        }
    );
    assert_eq!(all(&db), std::slice::from_ref(&moved));
    for bad in [
        json!({}),
        json!(null),
        json!([]),
        json!({"quote":"x"}),
        json!({"color":"blue","updatedAt":1}),
        json!({"color":null}),
        json!({"anchor":null}),
        json!({"anchor":{"startChar":1}}),
        json!({"note":3}),
        json!({"color":"green","note":"a".repeat(20_001)}),
    ] {
        field(db.annotation_update(&first.id, moved.updated_at, &bad));
    }
    assert_eq!(all(&db), [moved]);
}
#[test]
fn a_stale_change_is_refused_with_the_row_as_it_is() {
    let (_temp, db) = database();
    let read = db.annotation_add(passage(ID, place(0, 0, 4))).unwrap();
    let update = |at: i64, patch: Value| db.annotation_update(&read.id, at, &patch);
    // Many changes within one millisecond: each has its own version.
    let mut now = read.clone();
    for note in ["1", "2", "3", "4", "5"] {
        let next = update(now.updated_at, json!({"note":note})).unwrap();
        assert!(next.updated_at > now.updated_at);
        let stale = update(now.updated_at, json!({"note":"old draft"})).unwrap_err();
        assert_eq!(stale.code, ErrorCode::AnnotationChanged);
        assert_eq!(stale.details, Some(json!({"annotation":next})));
        now = next;
    }
    assert_eq!(all(&db), std::slice::from_ref(&now));
    // The clock was set back a day.
    let ahead = now.updated_at + 86_400_000;
    db.with(|c| {
        c.execute("UPDATE annotations SET updated_at=?1", [ahead])
            .unwrap();
        Ok(())
    })
    .unwrap();
    let next = update(ahead, json!({"color":"rose"})).unwrap();
    assert_eq!(next.updated_at, ahead + 1);
}
#[test]
fn removal_can_be_undone_and_an_id_is_never_used_again() {
    let (_temp, db) = database();
    let mut new = passage(ID, place(0, 0, 4));
    new.created_at = Some(1_700_000_000_000);
    let first = db.annotation_add(new.clone()).unwrap();
    db.annotation_remove(&first.id).unwrap();
    assert!(all(&db).is_empty());
    for result in [
        db.annotation_remove(&first.id),
        db.annotation_update(&first.id, first.updated_at, &json!({"color":"blue"}))
            .map(|_| ()),
    ] {
        let error = result.unwrap_err();
        assert_eq!(error.code, ErrorCode::AnnotationNotFound);
        assert_eq!(error.details, Some(json!({"id":first.id})));
    }
    let back = db.annotation_add(new).unwrap();
    assert_eq!(back.created_at, first.created_at);
    assert_ne!(back.id, first.id);
    for id in ["0", "-1", "01", " 1", "x", "9223372036854775808"] {
        assert_eq!(
            db.annotation_remove(id).unwrap_err().code,
            ErrorCode::InvalidArgument
        );
    }
}
#[test]
fn counts_name_only_books_that_would_lose_something_and_removal_takes_theirs() {
    let (_temp, db) = database();
    book(&db, OTHER, "Emma", "other");
    let nobody = "0".repeat(32);
    let ids = [OTHER.to_string(), nobody, ID.into(), ID.into()];
    assert!(db.annotations_count(&ids).unwrap().is_empty());
    for (id, note) in [(ID, None), (ID, Some("note".into())), (OTHER, None)] {
        let mut new = passage(id, place(0, 0, 4));
        new.note = note;
        db.annotation_add(new).unwrap();
    }
    let count = |book_id: &str, highlights, notes| AnnotationCount {
        book_id: book_id.into(),
        highlights,
        notes,
    };
    assert_eq!(
        db.annotations_count(&ids).unwrap(),
        [count(OTHER, 1, 0), count(ID, 2, 1)]
    );
    assert!(db.annotations_count(&[]).is_err());
    assert!(db.annotations_count(&["bad".into()]).is_err());
    db.remove(&[ID.into()]).unwrap();
    assert_eq!(db.annotations_count(&ids).unwrap(), [count(OTHER, 1, 0)]);
    assert_eq!(db.annotations_list(None).unwrap().books.len(), 1);
}
#[test]
fn a_write_that_fails_half_way_changes_nothing() {
    let (_temp, db) = database();
    let first = db.annotation_add(passage(ID, place(0, 0, 4))).unwrap();
    let trigger = |sql: &str| {
        db.with(|c| {
            c.execute_batch(sql).unwrap();
            Ok(())
        })
        .unwrap()
    };
    // Both fail after SQLite has already written the row.
    trigger(
        "CREATE TRIGGER full AFTER INSERT ON annotations BEGIN SELECT RAISE(ABORT,'disk full'); END; CREATE TRIGGER locked AFTER UPDATE ON annotations BEGIN SELECT RAISE(ABORT,'disk full'); END;",
    );
    let error = db.annotation_add(passage(ID, place(1, 0, 4))).unwrap_err();
    assert_eq!(error.code, ErrorCode::DbError);
    let patch = json!({"color":"rose","note":"new","anchor":place(9, 9, 9)});
    let error = db
        .annotation_update(&first.id, first.updated_at, &patch)
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::DbError);
    assert_eq!(all(&db), std::slice::from_ref(&first));
    // The same request works once the cause is gone: nothing was left open or used up.
    trigger("DROP TRIGGER full; DROP TRIGGER locked;");
    let changed = db
        .annotation_update(&first.id, first.updated_at, &patch)
        .unwrap();
    assert_eq!(all(&db), [changed]);
}

/// PRAGMA synchronous: 2 (FULL) syncs the log at every commit, 1 (NORMAL) leaves that for later.
#[test]
fn what_the_user_wrote_is_synced_and_everything_else_stays_fast() {
    let (_temp, db) = database();
    let sql = |sql: &str| {
        db.with(|c| {
            c.execute_batch(sql).unwrap();
            Ok(())
        })
        .unwrap()
    };
    let between = || {
        db.with(|c| {
            Ok(
                c.pragma_query_value(None, "synchronous", |r| r.get::<_, i64>(0))
                    .unwrap(),
            )
        })
        .unwrap()
    };
    // Each write notes the mode it runs in.
    sql("CREATE TABLE seen(write TEXT, mode INTEGER);
        CREATE TRIGGER a AFTER INSERT ON annotations BEGIN INSERT INTO seen SELECT 'add',synchronous FROM pragma_synchronous; END;
        CREATE TRIGGER u AFTER UPDATE ON annotations BEGIN INSERT INTO seen SELECT 'update',synchronous FROM pragma_synchronous; END;
        CREATE TRIGGER r AFTER DELETE ON annotations BEGIN INSERT INTO seen SELECT 'remove',synchronous FROM pragma_synchronous; END;");
    assert_eq!(between(), 1);
    let row = db.annotation_add(passage(ID, place(0, 0, 4))).unwrap();
    assert_eq!(between(), 1);
    let patch = json!({"note":"kept"});
    db.annotation_update(&row.id, row.updated_at, &patch)
        .unwrap();
    assert_eq!(between(), 1);
    db.annotation_remove(&row.id).unwrap();
    assert_eq!(between(), 1);
    let seen = db
        .with(|c| {
            let mut statement = c.prepare("SELECT write,mode FROM seen").unwrap();
            let rows = statement
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap();
            Ok(rows.collect::<Result<Vec<(String, i64)>, _>>().unwrap())
        })
        .unwrap();
    let full = |write: &str| (write.to_string(), 2);
    assert_eq!(seen, [full("add"), full("update"), full("remove")]);
    // The mode also comes back after a write that is refused or fails.
    let row = db.annotation_add(passage(ID, place(0, 0, 4))).unwrap();
    db.annotation_update(&row.id, 0, &patch).unwrap_err();
    assert_eq!(between(), 1);
    db.annotation_remove("999").unwrap_err();
    assert_eq!(between(), 1);
    sql(
        "CREATE TRIGGER full BEFORE INSERT ON annotations BEGIN SELECT RAISE(ABORT,'disk full'); END;",
    );
    db.annotation_add(passage(ID, place(1, 0, 4))).unwrap_err();
    assert_eq!(between(), 1);
}

const V3: [&str; 3] = [
    include_str!("../src/db/001_initial.sql"),
    include_str!("../src/db/002_chapter_read.sql"),
    include_str!("../src/db/003_epub_section_chars.sql"),
];
const V4: &str = include_str!("../src/db/004_txt_encodings.sql");
/// A database an earlier version left behind, with something in every table.
fn populated(path: &std::path::Path, version: usize) -> Connection {
    let c = Connection::open(path).unwrap();
    for sql in V3.iter().chain([&V4]).take(version) {
        c.execute_batch(sql).unwrap();
    }
    let locator = json!({"sectionIndex":2,"cfi":null,"charOffset":12,"globalCharOffset":34,"progress":0.4,"snippet":"中文😀"});
    c.execute_batch(&format!(
        r#"
        INSERT INTO books VALUES ('{ID}','txt','西游记','吴承恩','zh-Hans','x.txt','{ID}.txt',4,NULL,900,0.4,1,2,NULL,'{{"txtBasis":{{"params":"abc"}}}}');
        INSERT INTO books VALUES ('{OTHER}','epub','Emma','Jane Austen','en','e.epub','{OTHER}.epub',9,'library/covers/{OTHER}.jpg',50,1.0,3,4,5,'{{}}');
        INSERT INTO book_prefs VALUES ('{ID}','big5','gb18030','^x$',30,'line');
        INSERT INTO positions VALUES ('{ID}','{locator}',7);
        INSERT INTO bookmarks(book_id,locator_json,progress,chapter_title,snippet,created_at) VALUES ('{ID}','{locator}',0.4,'第三回','中文😀',8),('{OTHER}','{locator}',0.9,NULL,NULL,9);
        DELETE FROM bookmarks WHERE id=2;
        INSERT INTO sessions VALUES (1,'{ID}','2026-11-10',10,20,9,100,0.1,0.2),(2,'{OTHER}','2026-11-11',30,40,8,200,0.2,1.0);
        INSERT INTO chapter_read VALUES ('{ID}','t:gb18030@0',11),('{OTHER}','s:0#',12);
        INSERT INTO epub_section_chars VALUES ('{OTHER}','{}','{{"fileHash":"x"}}');
        "#,
        "a".repeat(64)
    ))
    .unwrap();
    c
}
fn rows(c: &Connection) -> Tables {
    [
        "books",
        "book_prefs",
        "positions",
        "bookmarks",
        "sessions",
        "chapter_read",
        "epub_section_chars",
        "sqlite_sequence WHERE name='bookmarks'",
    ]
    .map(|table| {
        let mut statement = c.prepare(&format!("SELECT * FROM {table}")).unwrap();
        let columns = statement.column_count();
        let rows = statement
            .query_map([], |r| (0..columns).map(|i| r.get(i)).collect())
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        (table.to_string(), rows)
    })
    .into()
}
type Tables = Vec<(String, Vec<Vec<Sql>>)>;
/// From version 3 the update also records which book files Folio made (own_files.rs). That record is
/// all it may add to a book: it has to be there, and without it the rows are the old ones.
fn without_own_files(mut tables: Tables) -> Tables {
    for book in &mut tables[0].1 {
        let Some(Sql::Text(meta)) = book.last_mut() else {
            panic!("meta_json comes last in books")
        };
        let mut json: serde_json::Value = serde_json::from_str(meta).unwrap();
        let own = json.as_object_mut().unwrap().remove("ownFiles");
        assert!(own.is_some_and(|own| own.is_array()));
        *meta = json.to_string();
    }
    tables
}
#[test]
fn updating_a_library_in_use_keeps_every_row_and_adds_an_empty_table() {
    for version in [3, 4] {
        let (_temp, p) = profile();
        let old = populated(&p.database, version);
        let before = rows(&old);
        assert!(before.iter().all(|(_, rows)| !rows.is_empty()));
        drop(old);
        let db = Database::open(p.clone(), p.root.join("library"));
        db.available().unwrap();
        let kept = |c: &Connection| match version {
            3 => without_own_files(rows(c)),
            _ => rows(c),
        };
        db.with(|c| {
            assert_eq!(kept(c), before, "from v{version}");
            let problems: i64 = c
                .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
                    r.get(0)
                })
                .unwrap();
            assert_eq!(problems, 0);
            Ok(())
        })
        .unwrap();
        // The copy made first is the old library, whole.
        let backup = Connection::open(p.root.join(format!("library.db.bak-v{version}"))).unwrap();
        assert_eq!(rows(&backup), before);
        assert!(db.annotations_list(None).unwrap().annotations.is_empty());
        let added = db.annotation_add(passage(ID, place(2, 12, 4))).unwrap();
        drop(db);
        let db = Database::open(p.clone(), p.root.join("library"));
        assert_eq!(all(&db), [added]);
        db.with(|c| {
            assert_eq!(kept(c), before);
            Ok(())
        })
        .unwrap();
        db.remove(&[ID.into()]).unwrap();
        assert!(db.annotations_list(None).unwrap().annotations.is_empty());
    }
}
#[test]
fn an_update_that_fails_leaves_the_library_at_its_version() {
    let (_temp, p) = profile();
    let old = populated(&p.database, 4);
    let before = rows(&old);
    // The table can be made, its index cannot.
    old.execute_batch("CREATE TABLE annotations_book(x)")
        .unwrap();
    drop(old);
    let db = Database::open(p.clone(), p.root.join("library"));
    assert_eq!(
        db.annotations_list(None).unwrap_err().code,
        ErrorCode::DbError
    );
    drop(db);
    let c = Connection::open(&p.database).unwrap();
    assert_eq!(rows(&c), before);
    let left: (i64, i64) = c
        .query_row(
            "SELECT (SELECT user_version FROM pragma_user_version),(SELECT count(*) FROM sqlite_schema WHERE name='annotations')",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(left, (4, 0));
}

#[test]
fn new_txt_pages_and_encodings_leave_annotations_where_they_are() {
    let (_temp, p) = profile();
    let library = p.default_library(|| panic!("Documents")).unwrap();
    let db = Database::open(p, library);
    let text: String = (1..=30)
        .map(|i| {
            format!(
                "〈{i}〉 起点\n{}",
                format!("　　第{i}天，他又走了很远的路。\n").repeat(40)
            )
        })
        .collect();
    book(&db, ID, "TXT", &text);
    let mut rules =
        serde_json::from_str::<Settings>(include_str!("../../contract/settings.defaults.json"))
            .unwrap()
            .txt;
    let parts = db.txt_prepare(ID, &rules).unwrap();
    for i in 0..3 {
        db.annotation_add(passage(ID, place(i, 40, 12))).unwrap();
    }
    let locator = json!({"sectionIndex":1,"cfi":null,"charOffset":40,"globalCharOffset":parts.sections[1].start_char + 40,"progress":0.3,"snippet":""});
    db.bookmark_add(ID, locator, None, None).unwrap();
    let (kept, bookmark) = (all(&db), db.bookmarks_list(ID).unwrap());
    rules.chapter_regex = "^〈[0-9]+〉.*$".into();
    let chapters = db.txt_prepare(ID, &rules).unwrap();
    assert_ne!(chapters.sections.len(), parts.sections.len());
    assert_eq!(all(&db), kept);
    // The bookmark did move, so the pages really were different.
    assert_ne!(db.bookmarks_list(ID).unwrap(), bookmark);
    for encoding in ["windows-1252", "auto"] {
        db.txt_prefs_set(ID, json!({"encoding":encoding})).unwrap();
        db.txt_prepare(ID, &rules).unwrap();
        assert_eq!(all(&db), kept, "{encoding}");
    }
}
#[test]
fn moving_the_library_leaves_annotations_alone() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.test-profile/notes");
    fs::create_dir_all(&root).unwrap();
    let temp = tempfile::tempdir_in(e_reader_lib::profile::canonical(&root).unwrap()).unwrap();
    let profile = Profile::resolve(Some(temp.path().join("profile").into_os_string()), || {
        panic!("real profile")
    })
    .unwrap();
    let mut settings = settings::load(&profile, || panic!("Documents")).unwrap();
    let default = settings.library_dir.clone();
    let db = Database::open(profile.clone(), default.clone());
    book(&db, ID, "TXT", "text");
    db.annotation_add(passage(ID, place(0, 0, 4))).unwrap();
    let kept = db.annotations_list(None).unwrap();
    let elsewhere = temp.path().join("books");
    let mut change = |path: Option<&str>, move_files| {
        library_folder::change(&profile, &db, &mut settings, path, move_files, &default).unwrap()
    };
    assert_eq!(change(elsewhere.to_str(), true).moved, 1);
    assert_eq!(db.annotations_list(None).unwrap(), kept);
    // Back without the file: the book is missing, its notes are not.
    change(None, false);
    assert!(db.get(ID).unwrap().file_missing);
    assert_eq!(db.annotations_list(None).unwrap(), kept);
}

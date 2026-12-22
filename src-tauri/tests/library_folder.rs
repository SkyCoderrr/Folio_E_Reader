use e_reader_lib::{
    contract::*,
    db::{Database, NewBook},
    import::{ImportEvent, Library},
    library_folder,
    profile::Profile,
    settings::{self, LoadedSettings},
};
use std::{
    fs,
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};
const ID: &str = "0123456789abcdef0123456789abcdef";
fn fixture() -> (tempfile::TempDir, Database, LoadedSettings) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.test-profile/folder-tests");
    fs::create_dir_all(&root).unwrap();
    let temp = tempfile::tempdir_in(e_reader_lib::profile::canonical(&root).unwrap()).unwrap();
    let profile = Profile::resolve(Some(temp.path().join("profile").into_os_string()), || {
        panic!("owner profile")
    })
    .unwrap();
    let settings = settings::load(&profile, || panic!("Documents")).unwrap();
    let db = Database::open(profile, settings.library_dir.clone());
    (temp, db, settings)
}
fn book(db: &Database) {
    fs::create_dir_all(db.library_dir()).unwrap();
    fs::write(db.library_dir().join(format!("{ID}.txt")), "book").unwrap();
    db.insert(&NewBook {
        id: ID.into(),
        format: "txt".into(),
        title: "Book".into(),
        author: None,
        language: None,
        file_name: "original.txt".into(),
        file_size: 4,
        cover: false,
        metadata: serde_json::json!({}),
    })
    .unwrap();
}
fn change(
    db: &Database,
    settings: &mut LoadedSettings,
    path: Option<&str>,
    moves: bool,
) -> Result<LibrarySetFolderResult, AppError> {
    library_folder::change(
        &db.profile,
        db,
        settings,
        path,
        moves,
        &db.profile.root.join("library"),
    )
}
#[test]
fn moves_generated_files_and_updates_runtime_and_saved_root() {
    let (temp, db, mut settings) = fixture();
    book(&db);
    let old = db.get(ID).unwrap().file_path;
    let destination = temp.path().join("books");
    let dest = destination.to_str().unwrap();
    let result = change(&db, &mut settings, Some(dest), true).unwrap();
    assert_eq!(result.moved, 1);
    assert!(result.failed.is_empty());
    assert!(!Path::new(&old).exists());
    assert_eq!(
        fs::read(destination.join(format!("{ID}.txt"))).unwrap(),
        b"book"
    );
    assert!(!db.get(ID).unwrap().file_missing);
    assert_eq!(db.library_dir(), destination);
    assert_eq!(
        settings::load(&db.profile, || panic!())
            .unwrap()
            .library_dir,
        destination
    );
    let result = change(&db, &mut settings, None, true).unwrap();
    assert_eq!(result.moved, 1);
    assert!(settings.effective.library.folder.is_none());
}
#[test]
fn no_move_keeps_source_and_reports_missing_at_new_root() {
    let (temp, db, mut settings) = fixture();
    book(&db);
    let old = db.get(ID).unwrap().file_path;
    let destination = temp.path().join("books");
    let result = change(&db, &mut settings, destination.to_str(), false).unwrap();
    assert_eq!(result.moved, 0);
    assert!(Path::new(&old).exists());
    assert!(db.get(ID).unwrap().file_missing);
}
#[test]
fn missing_file_is_a_per_book_failure_after_folder_commit() {
    let (temp, db, mut settings) = fixture();
    book(&db);
    fs::remove_file(db.get(ID).unwrap().file_path).unwrap();
    let dest = temp.path().join("books");
    let result = change(&db, &mut settings, dest.to_str(), true).unwrap();
    assert_eq!(result.failed.len(), 1);
    assert_eq!(result.failed[0].book_id, ID);
    assert_eq!(db.library_dir(), dest);
    assert!(db.get(ID).unwrap().file_missing);
}
#[test]
fn rejects_invalid_protected_and_malformed_paths_without_changes() {
    let (_temp, db, mut settings) = fixture();
    let previous = settings.effective.clone();
    for path in [
        "relative",
        r"\\.\C:\books",
        r"\\server",
        "C:\\bad\0name",
        db.profile.root.to_str().unwrap(),
        db.profile.cache.to_str().unwrap(),
        db.profile.covers.to_str().unwrap(),
        db.profile.root.parent().unwrap().to_str().unwrap(),
    ] {
        let result = library_folder::change(
            &db.profile,
            &db,
            &mut settings,
            Some(path),
            true,
            &db.profile.root.join("library"),
        );
        assert_eq!(
            result.unwrap_err().code,
            ErrorCode::LibraryFolderInvalid,
            "{path}"
        );
    }
    assert_eq!(settings.effective, previous);
    assert!(!db.profile.settings.exists());
}
#[test]
fn settings_failure_preserves_source_and_effective_root() {
    let (temp, db, mut settings) = fixture();
    book(&db);
    let old = db.library_dir();
    let dest = temp.path().join("books");
    fs::create_dir(&db.profile.settings).unwrap();
    change(&db, &mut settings, dest.to_str(), true).unwrap_err();
    assert_eq!(db.library_dir(), old);
    assert!(!db.get(ID).unwrap().file_missing);
    assert!(settings.effective.library.folder.is_none());
}
#[test]
fn destination_collision_never_overwrites_unowned_file() {
    let (temp, db, mut settings) = fixture();
    book(&db);
    let dest = temp.path().join("books");
    fs::create_dir(&dest).unwrap();
    let collision = dest.join(format!("{ID}.txt"));
    fs::write(&collision, "unowned").unwrap();
    assert_eq!(
        change(&db, &mut settings, dest.to_str(), true)
            .unwrap_err()
            .code,
        ErrorCode::LibraryFolderInvalid
    );
    assert_eq!(fs::read(collision).unwrap(), b"unowned");
    assert!(!db.get(ID).unwrap().file_missing);
}
#[test]
fn same_canonical_default_is_noop_without_settings_write() {
    let (_temp, db, mut settings) = fixture();
    let path = db.profile.root.join("library/../library");
    let result = change(&db, &mut settings, path.to_str(), true).unwrap();
    assert_eq!(result.moved, 0);
    assert!(!db.profile.settings.exists());
    assert!(settings.effective.library.folder.is_none());
}
#[test]
fn imports_after_a_folder_change_use_the_new_root_and_clean_journal() {
    let (temp, db, mut settings) = fixture();
    let source = temp.path().join("original.txt");
    fs::write(&source, "original book").unwrap();
    let (done_tx, done_rx) = std::sync::mpsc::channel();
    let library = Library::start(db, move |event| {
        if let ImportEvent::Done(result) = event {
            done_tx.send(result).unwrap();
        }
    });
    library
        .enqueue("before".into(), vec![source.to_string_lossy().into_owned()])
        .unwrap();
    done_rx.recv_timeout(Duration::from_secs(20)).unwrap();
    let dest = temp.path().join("books");
    library
        .with_idle(|| {
            library.prepare_folder_change()?;
            change(&library.db, &mut settings, dest.to_str(), true)
        })
        .unwrap();
    fs::write(&source, "another book").unwrap();
    library
        .enqueue("after".into(), vec![source.to_string_lossy().into_owned()])
        .unwrap();
    assert_eq!(
        done_rx.recv_timeout(Duration::from_secs(20)).unwrap().added,
        1
    );
    library
        .with_idle(|| {
            assert!(
                library
                    .db
                    .list()?
                    .iter()
                    .all(
                        |book| Path::new(&book.file_path).parent() == Some(dest.as_path())
                            && !book.file_missing
                    )
            );
            library.prepare_folder_change()
        })
        .unwrap();
    library.close();
}
#[test]
fn folder_barrier_waits_for_entire_accepted_import_jobs() {
    let (temp, db, _settings) = fixture();
    let source = temp.path().join("input.txt");
    fs::write(&source, "chapter\nbook content").unwrap();
    let (entered_tx, entered_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let release = Mutex::new(release_rx);
    let library = Arc::new(Library::start(db, move |event| {
        if let ImportEvent::Item(_) = event {
            entered_tx.send(()).unwrap();
            release.lock().unwrap().recv().unwrap();
        }
    }));
    library
        .enqueue("one".into(), vec![source.to_string_lossy().into_owned()])
        .unwrap();
    entered_rx.recv_timeout(Duration::from_secs(20)).unwrap();
    let (done_tx, done_rx) = std::sync::mpsc::channel();
    let other = library.clone();
    let worker = std::thread::spawn(move || {
        other
            .with_idle(|| {
                done_tx.send(()).unwrap();
                Ok(())
            })
            .unwrap()
    });
    assert!(done_rx.recv_timeout(Duration::from_millis(80)).is_err());
    release_tx.send(()).unwrap();
    done_rx.recv_timeout(Duration::from_secs(20)).unwrap();
    worker.join().unwrap();
    library.close();
}

#[test]
fn folder_commit_uses_short_settings_section_and_preserves_concurrent_changes() {
    let (temp, db, settings) = fixture();
    book(&db);
    let live = Mutex::new(settings.clone());
    let mut snapshot = settings;
    let destination = temp.path().join("changed");
    let old_file = db.get(ID).unwrap().file_path;
    // Another settings change made after the snapshot was taken.
    live.lock().unwrap().effective.stats.enabled = false;
    let result = library_folder::change_with_commit(
        &db.profile,
        &db,
        &mut snapshot,
        destination.to_str(),
        true,
        &db.profile.root.join("library"),
        |candidate| {
            assert!(Path::new(&old_file).exists(), "commit must precede moves");
            let mut settings = live.try_lock().unwrap();
            let mut merged = settings.clone();
            merged.effective.library = candidate.effective.library.clone();
            merged.library_dir = candidate.library_dir.clone();
            merged.write(&db.profile.settings)?;
            *settings = merged;
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(result.moved, 1);
    assert!(!live.lock().unwrap().effective.stats.enabled);
    assert!(
        !settings::load(&db.profile, || panic!())
            .unwrap()
            .effective
            .stats
            .enabled
    );
}

#[test]
fn choosing_custom_folder_does_not_require_the_default_root_to_be_valid() {
    let (temp, db, mut settings) = fixture();
    let default = db.library_dir();
    fs::write(&default, "default folder is unavailable").unwrap();
    let destination = temp.path().join("available");
    change(&db, &mut settings, destination.to_str(), false).unwrap();
    assert_eq!(db.library_dir(), destination);
    assert!(!db.library_offline());
    assert!(settings.effective.library.folder.is_some());
}

/// A book as an import would store it, so that its content matches its id.
fn real_book(db: &Database, text: &str) -> BookRecord {
    let source = db.profile.root.with_file_name("source.txt");
    fs::write(&source, text).unwrap();
    let mut journal = e_reader_lib::import::journal::Journal::load(db).unwrap();
    e_reader_lib::import::pipeline::item(db, &mut journal, &source)
        .unwrap()
        .1
        .unwrap()
}
/// Records which files of a book Folio wrote, for a state that a test sets up by hand.
fn made(db: &Database, id: &str, files: &[&Path]) {
    let files = serde_json::json!(files).to_string();
    db.with(|c| {
        let sql =
            "UPDATE books SET meta_json=json_set(meta_json,'$.ownFiles',json(?2)) WHERE id=?1";
        c.execute(sql, [id, &files])
            .map_err(e_reader_lib::db::db_error)?;
        Ok(())
    })
    .unwrap();
}
#[test]
fn moving_back_after_a_half_finished_move_accepts_the_copy_that_never_left() {
    let (temp, db, mut settings) = fixture();
    let first = real_book(&db, "first");
    let second = real_book(&db, "second");
    let books = temp.path().join("books");
    change(&db, &mut settings, books.to_str(), true).unwrap();
    // Folio was killed here: the second book is complete only in the old folder.
    fs::write(
        db.profile.root.join("folder-move.json"),
        serde_json::json!({"from":[Path::new(&first.file_path).parent()],"to":books}).to_string(),
    )
    .unwrap();
    fs::write(&second.file_path, "second").unwrap();
    fs::write(db.get(&second.id).unwrap().file_path, "sec").unwrap();
    assert!(db.get(&second.id).unwrap().file_missing);
    let result = change(&db, &mut settings, None, true).unwrap();
    assert_eq!((result.moved, result.failed.len()), (2, 0));
    assert_eq!(fs::read(&first.file_path).unwrap(), b"first");
    assert_eq!(fs::read(&second.file_path).unwrap(), b"second");
    assert!(db.list().unwrap().iter().all(|b| !b.file_missing));
    assert_eq!(fs::read_dir(&books).unwrap().count(), 0);
}
#[test]
fn copies_that_were_already_in_the_new_folder_do_not_cost_the_old_files() {
    let (temp, db, mut settings) = fixture();
    let synced = real_book(&db, "synced");
    let gone = real_book(&db, "gone");
    fs::remove_file(&gone.file_path).unwrap();
    // Other software keeps the two folders the same and would repeat a deletion.
    let books = temp.path().join("books");
    fs::create_dir(&books).unwrap();
    let copy = books.join(format!("{}.txt", synced.id));
    fs::write(&copy, "synced").unwrap();
    let record = db.profile.root.join("folder-move.json");
    let mut saved = Vec::new();
    let result = library_folder::change_with_commit(
        &db.profile,
        &db,
        &mut settings,
        books.to_str(),
        true,
        &db.profile.root.join("library"),
        |candidate| {
            saved = fs::read(&record).unwrap();
            candidate.write(&db.profile.settings)
        },
    )
    .unwrap();
    assert_eq!((result.moved, result.failed.len()), (1, 1));
    assert!(copy.exists() && Path::new(&synced.file_path).exists());
    // Nor does the next start after a quit in the middle of the command.
    fs::write(&record, saved).unwrap();
    library_folder::resume(
        &db,
        &Default::default(),
        &std::sync::atomic::AtomicBool::new(false),
        &mut false,
    )
    .unwrap();
    assert!(copy.exists() && Path::new(&synced.file_path).exists());
    assert!(!record.exists());
    // The way back finds the old file in place, and leaves the other one.
    let result = change(&db, &mut settings, None, true).unwrap();
    assert_eq!(result.moved, 1);
    assert!(copy.exists() && Path::new(&synced.file_path).exists());
}
#[test]
fn a_failed_settings_write_leaves_no_move_to_resume() {
    let (temp, db, mut settings) = fixture();
    book(&db);
    fs::create_dir(&db.profile.settings).unwrap();
    change(&db, &mut settings, temp.path().join("books").to_str(), true).unwrap_err();
    assert!(!db.profile.root.join("folder-move.json").exists());
}
#[test]
fn an_unplugged_library_drive_does_not_block_choosing_another_folder() {
    let (temp, db, mut settings) = fixture();
    // A drive letter without a drive, or on other systems just a folder that is gone.
    let gone = (b'D'..=b'Y')
        .rev()
        .map(|letter| format!("{}:\\", letter as char))
        .find(|drive| cfg!(windows) && !Path::new(drive).exists())
        .map_or(temp.path().join("gone"), Into::into)
        .join("lib");
    let stage = gone.join(".import-1-1.tmp");
    let committed = gone.join(format!("{ID}.txt"));
    let journal = db.profile.root.join("import-journal.json");
    fs::write(
        &journal,
        serde_json::json!([
            {"path":stage,"book_id":null,"durable":false,"root":gone},
            {"path":committed,"book_id":ID,"durable":true,"root":gone},
            // Written by an older version.
            {"path":stage,"book_id":null,"durable":false},
        ])
        .to_string(),
    )
    .unwrap();
    book(&db);
    let mut offline = Database::open(db.profile.clone(), gone.clone());
    offline.require_existing_library(true);
    settings.library_dir = gone.clone();
    let library = Library::start(offline, |_| {});
    let books = temp.path().join("books");
    library
        .with_idle(|| {
            library.prepare_folder_change()?;
            change(&library.db, &mut settings, books.to_str(), false)
        })
        .unwrap();
    library.close();
    offline = Database::open(db.profile.clone(), books);
    // Imports into the new folder work, and the old entries wait for the drive.
    let source = temp.path().join("next.txt");
    fs::write(&source, "next").unwrap();
    let mut entries = e_reader_lib::import::journal::Journal::load(&offline).unwrap();
    e_reader_lib::import::pipeline::item(&offline, &mut entries, &source).unwrap();
    let kept: Vec<serde_json::Value> =
        serde_json::from_slice(&fs::read(&journal).unwrap()).unwrap();
    assert!(kept.iter().any(|e| e["path"] == serde_json::json!(stage)));
}
#[test]
fn a_reconnected_folder_is_cleaned_but_keeps_every_book_the_library_knows() {
    let (temp, db, _settings) = fixture();
    book(&db);
    let old = temp.path().join("old");
    fs::create_dir(&old).unwrap();
    let stage = old.join(".import-1-1.tmp");
    let only_copy = old.join(format!("{ID}.txt"));
    let foreign = old.join("notes.txt");
    for file in [&stage, &only_copy, &foreign] {
        fs::write(file, "x").unwrap();
    }
    let journal = db.profile.root.join("import-journal.json");
    let entry = |path: &Path, id: Option<&str>| serde_json::json!({"path":path,"book_id":id,"durable":id.is_some(),"root":old});
    fs::write(
        &journal,
        serde_json::json!([entry(&stage, None), entry(&only_copy, Some(ID))]).to_string(),
    )
    .unwrap();
    let mut entries = e_reader_lib::import::journal::Journal::load(&db).unwrap();
    assert!(stage.exists(), "other folders are left to reconcile_all");
    entries.reconcile_all(&db).unwrap();
    assert!(!stage.exists());
    assert!(only_copy.exists());
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&fs::read(&journal).unwrap()).unwrap(),
        serde_json::json!([])
    );
    // The folder of an entry does not make arbitrary names deletable.
    fs::write(
        &journal,
        serde_json::json!([entry(&foreign, None)]).to_string(),
    )
    .unwrap();
    assert!(e_reader_lib::import::journal::Journal::load(&db).is_err());
    assert!(foreign.exists());
}
#[test]
fn a_second_name_of_the_same_folder_changes_the_setting_and_no_file() {
    let (temp, db, mut settings) = fixture();
    let book = real_book(&db, "book");
    let books = temp.path().join("books");
    change(&db, &mut settings, books.to_str(), true).unwrap();
    let file = db.get(&book.id).unwrap().file_path;
    // Stands in for a server name and its address: another spelling, one folder.
    settings.library_dir = temp.path().join("profile").join("..").join("books");
    let result = change(&db, &mut settings, books.to_str(), true).unwrap();
    assert_eq!((result.moved, result.failed.len()), (0, 0));
    assert_eq!(fs::read(&file).unwrap(), b"book");
    assert_eq!(settings.library_dir, books);
    assert_eq!(fs::read_dir(&books).unwrap().count(), 1);
    assert!(!db.profile.root.join("folder-move.json").exists());
}
#[test]
fn a_third_folder_also_gets_the_books_an_unfinished_move_left_in_the_first() {
    let (temp, db, mut settings) = fixture();
    let left = real_book(&db, "left behind");
    let moved = real_book(&db, "moved");
    let first = db.library_dir();
    let second = temp.path().join("second");
    let third = temp.path().join("third");
    change(&db, &mut settings, second.to_str(), true).unwrap();
    fs::rename(db.get(&left.id).unwrap().file_path, &left.file_path).unwrap();
    made(&db, &left.id, &[Path::new(&left.file_path)]);
    let record = db.profile.root.join("folder-move.json");
    fs::write(
        &record,
        serde_json::json!({"from":[first],"to":second}).to_string(),
    )
    .unwrap();
    let result = change(&db, &mut settings, third.to_str(), true).unwrap();
    assert_eq!((result.moved, result.failed.len()), (2, 0));
    assert!(!Path::new(&left.file_path).exists());
    assert!(db.list().unwrap().iter().all(|b| !b.file_missing));
    assert_eq!(fs::read_dir(&third).unwrap().count(), 2);
    assert!(third.join(format!("{}.txt", moved.id)).exists());
    assert!(!record.exists());
}
#[test]
fn a_first_folder_on_an_unplugged_drive_is_remembered_across_a_second_move() {
    let (temp, db, mut settings) = fixture();
    let book = real_book(&db, "book");
    let away = temp.path().join("away");
    let second = temp.path().join("second");
    let third = temp.path().join("third");
    let name = format!("{}.txt", book.id);
    fs::create_dir(&second).unwrap();
    change(&db, &mut settings, second.to_str(), false).unwrap();
    fs::remove_file(&book.file_path).unwrap();
    made(&db, &book.id, &[&away.join(&name)]);
    let record = db.profile.root.join("folder-move.json");
    fs::write(
        &record,
        serde_json::json!({"from":[away],"to":second}).to_string(),
    )
    .unwrap();
    let result = change(&db, &mut settings, third.to_str(), true).unwrap();
    assert_eq!((result.moved, result.failed.len()), (0, 1));
    // The drive is back at the next start.
    fs::create_dir(&away).unwrap();
    fs::write(away.join(&name), "book").unwrap();
    library_folder::resume(
        &db,
        &Default::default(),
        &std::sync::atomic::AtomicBool::new(false),
        &mut false,
    )
    .unwrap();
    assert_eq!(fs::read(third.join(&name)).unwrap(), b"book");
    assert!(!away.join(&name).exists() && !record.exists());
}
#[test]
fn importing_a_book_that_waits_in_an_old_folder_restores_it_at_once() {
    let (temp, db, mut settings) = fixture();
    let old = real_book(&db, "book").file_path;
    let books = temp.path().join("books");
    change(&db, &mut settings, books.to_str(), false).unwrap();
    fs::write(
        db.profile.root.join("folder-move.json"),
        serde_json::json!({"from":[Path::new(&old).parent()],"to":books}).to_string(),
    )
    .unwrap();
    let again = real_book(&db, "book");
    assert!(!again.file_missing);
    assert_eq!(fs::read(&again.file_path).unwrap(), b"book");
    library_folder::resume(
        &db,
        &Default::default(),
        &std::sync::atomic::AtomicBool::new(false),
        &mut false,
    )
    .unwrap();
    assert!(!Path::new(&old).exists() && Path::new(&again.file_path).exists());
}
fn add(db: &Database, source: &Path) -> BookRecord {
    let mut journal = e_reader_lib::import::journal::Journal::load(db).unwrap();
    let (_, book) = e_reader_lib::import::pipeline::item(db, &mut journal, source).unwrap();
    book.unwrap()
}
fn resume(db: &Database) {
    let closing = std::sync::atomic::AtomicBool::new(false);
    library_folder::resume(db, &Default::default(), &closing, &mut false).unwrap();
}
fn unfinished(db: &Database, from: &[&Path], to: &Path, kept: &[&str]) {
    fs::write(
        db.profile.root.join("folder-move.json"),
        serde_json::json!({"from":from,"to":to,"kept":kept}).to_string(),
    )
    .unwrap();
}
#[test]
fn a_file_added_from_inside_the_library_folder_stays_when_the_library_moves() {
    let (temp, db, mut settings) = fixture();
    let first = db.library_dir();
    fs::create_dir_all(&first).unwrap();
    let id = blake3::hash(b"mine").to_hex()[..32].to_string();
    let original = first.join(format!("{id}.txt"));
    fs::write(&original, "mine").unwrap();
    add(&db, &original);
    let second = temp.path().join("second");
    let result = change(&db, &mut settings, second.to_str(), true).unwrap();
    assert_eq!((result.moved, result.failed.len()), (1, 0));
    let copy = second.join(format!("{id}.txt"));
    assert!(copy.exists() && original.exists());
    assert!(!db.profile.root.join("folder-move.json").exists());
    // The next move takes the copy along. Removal deletes it, and never the original.
    let third = temp.path().join("third");
    change(&db, &mut settings, third.to_str(), true).unwrap();
    assert!(!copy.exists());
    db.remove(&[id]).unwrap();
    assert_eq!(fs::read_dir(&third).unwrap().count(), 0);
    assert_eq!(fs::read(&original).unwrap(), b"mine");
}
#[test]
fn a_book_added_from_the_old_folder_of_an_unfinished_move_keeps_its_file() {
    for removed_first in [false, true] {
        let (temp, db, _settings) = fixture();
        fs::create_dir_all(db.library_dir()).unwrap();
        let old = temp.path().join("old");
        fs::create_dir(&old).unwrap();
        let id = blake3::hash(b"mine").to_hex()[..32].to_string();
        let original = old.join(format!("{id}.txt"));
        fs::write(&original, "mine").unwrap();
        unfinished(&db, &[&old], &db.library_dir(), &[]);
        let copy = add(&db, &original).file_path;
        if !removed_first {
            resume(&db);
            assert!(original.exists());
        }
        db.remove(&[id]).unwrap();
        assert!(original.exists() && !Path::new(&copy).exists());
    }
}
#[test]
fn leaving_the_books_ends_the_say_of_an_earlier_move() {
    let (temp, db, mut settings) = fixture();
    let book = real_book(&db, "book");
    let second = temp.path().join("second");
    fs::create_dir(&second).unwrap();
    let there = second.join(format!("{}.txt", book.id));
    fs::write(&there, "book").unwrap();
    change(&db, &mut settings, second.to_str(), true).unwrap();
    // Another book did not make it, so the record is still there.
    let first = Path::new(&book.file_path).parent().unwrap();
    unfinished(&db, &[first], &second, &[&book.id]);
    let third = temp.path().join("third");
    change(&db, &mut settings, third.to_str(), false).unwrap();
    db.remove(&[book.id]).unwrap();
    assert!(Path::new(&book.file_path).exists() && there.exists());
}
#[test]
fn copies_an_earlier_move_had_to_keep_also_survive_the_next_one() {
    let (temp, db, mut settings) = fixture();
    let book = real_book(&db, "book");
    let second = temp.path().join("second");
    fs::create_dir(&second).unwrap();
    let there = second.join(format!("{}.txt", book.id));
    fs::write(&there, "book").unwrap();
    change(&db, &mut settings, second.to_str(), true).unwrap();
    let first = Path::new(&book.file_path).parent().unwrap();
    unfinished(&db, &[first], &second, &[&book.id]);
    let third = temp.path().join("third");
    let result = change(&db, &mut settings, third.to_str(), true).unwrap();
    assert_eq!((result.moved, result.failed.len()), (1, 0));
    assert!(!db.get(&book.id).unwrap().file_missing);
    assert!(Path::new(&book.file_path).exists() && there.exists());
}
/// Books `both` and `only` stayed in the first folder when the library moved to the second. The
/// user then chose a third one, left the books where they were, and added `both` again.
fn left_behind() -> (
    tempfile::TempDir,
    Database,
    LoadedSettings,
    [BookRecord; 2],
    [std::path::PathBuf; 2],
) {
    let (temp, db, mut settings) = fixture();
    let first = db.library_dir();
    let books = [real_book(&db, "both"), real_book(&db, "only")];
    let second = temp.path().join("second");
    let third = temp.path().join("third");
    change(&db, &mut settings, second.to_str(), true).unwrap();
    for book in &books {
        fs::rename(db.get(&book.id).unwrap().file_path, &book.file_path).unwrap();
        made(&db, &book.id, &[Path::new(&book.file_path)]);
    }
    unfinished(&db, &[&first], &second, &[]);
    change(&db, &mut settings, third.to_str(), false).unwrap();
    let again = real_book(&db, "both");
    assert_eq!(Path::new(&again.file_path).parent().unwrap(), third);
    (temp, db, settings, books, [second, third])
}
#[test]
fn a_move_from_a_later_folder_leaves_what_the_user_left_in_an_earlier_one() {
    let (temp, db, mut settings, [both, only], [_, third]) = left_behind();
    let fourth = temp.path().join("fourth");
    let result = change(&db, &mut settings, fourth.to_str(), true).unwrap();
    assert_eq!((result.moved, result.failed.len()), (1, 1));
    assert_eq!(result.failed[0].book_id, only.id);
    assert_eq!(fs::read_dir(&third).unwrap().count(), 0);
    assert_eq!(fs::read_dir(&fourth).unwrap().count(), 1);
    resume(&db);
    for left in [&both, &only] {
        assert!(Path::new(&left.file_path).exists());
    }
    assert!(!db.profile.root.join("folder-move.json").exists());
    db.remove(&[both.id]).unwrap();
    assert!(Path::new(&both.file_path).exists());
}
#[test]
fn a_move_back_to_the_folder_of_an_unfinished_one_also_finishes_that() {
    let (_temp, db, mut settings, [_, only], [second, _]) = left_behind();
    let result = change(&db, &mut settings, second.to_str(), true).unwrap();
    assert_eq!((result.moved, result.failed.len()), (2, 0));
    assert_eq!(fs::read_dir(&second).unwrap().count(), 2);
    assert!(!Path::new(&only.file_path).exists());
    assert!(!db.profile.root.join("folder-move.json").exists());
}
#[test]
fn a_failed_settings_write_keeps_the_record_of_a_move_the_user_left() {
    let (temp, db, mut settings, _, _) = left_behind();
    let record = db.profile.root.join("folder-move.json");
    let read =
        || -> serde_json::Value { serde_json::from_slice(&fs::read(&record).unwrap()).unwrap() };
    let before = read();
    library_folder::change_with_commit(
        &db.profile,
        &db,
        &mut settings,
        temp.path().join("fourth").to_str(),
        true,
        &db.profile.root.join("library"),
        |_| Err(AppError::new(ErrorCode::IoError, "disk full")),
    )
    .unwrap_err();
    let after = read();
    assert_eq!(
        (&after["from"], &after["to"]),
        (&before["from"], &before["to"])
    );
}

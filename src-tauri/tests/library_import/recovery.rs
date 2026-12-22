use super::*;

#[test]
fn database_insert_failure_cleans_published_copy_cover_and_staging() {
    let (temp, db) = database();
    let source = temp.path().join("source.epub");
    epub(
        &source,
        "",
        r#"<item id="c" href="cover.png" properties="cover-image"/>"#,
        true,
        None,
    );
    db.with(|c| c.execute_batch("CREATE TRIGGER fail_import BEFORE INSERT ON books BEGIN SELECT RAISE(ABORT,'test failure'); END;").map_err(e_reader_lib::db::db_error)).unwrap();
    let error = import::pipeline::item(&db, &mut Journal::load(&db).unwrap(), &source).unwrap_err();
    assert_eq!(error.code, ErrorCode::DbError);
    assert!(source.exists());
    assert!(db.list().unwrap().is_empty());
    let files: Vec<_> = walkdir::WalkDir::new(db.library_dir())
        .into_iter()
        .map(Result::unwrap)
        .filter(|e| e.file_type().is_file())
        .collect();
    assert!(files.is_empty(), "owned files were left behind");
}
fn names(folder: &Path) -> Vec<String> {
    let mut names: Vec<_> = fs::read_dir(folder)
        .unwrap()
        .map(|e| e.unwrap())
        .filter(|e| e.file_type().unwrap().is_file())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}
#[test]
fn unowned_hash_named_files_are_set_aside_never_overwritten_or_deleted() {
    let (temp, db) = database();
    let source = temp.path().join("source.txt");
    fs::write(&source, "source").unwrap();
    let id = blake3::hash(b"source").to_hex()[..32].to_string();
    fs::create_dir(db.library_dir()).unwrap();
    for name in [format!("{id}.txt"), format!(".{id}.txt.part")] {
        fs::write(db.library_dir().join(name), "unowned").unwrap();
    }
    let book = add(&db, &source);
    assert_eq!(fs::read(&book.file_path).unwrap(), b"source");
    assert_eq!(fs::read(source).unwrap(), b"source");
    let names = names(&db.library_dir());
    assert_eq!(names.len(), 3, "{names:?}");
    for name in names.iter().filter(|n| **n != format!("{id}.txt")) {
        assert!(name.contains(".bak-"), "{name}");
        assert_eq!(fs::read(db.library_dir().join(name)).unwrap(), b"unowned");
    }
}
#[cfg(windows)]
#[test]
fn importing_again_replaces_a_copy_that_cannot_be_opened_and_keeps_it_aside() {
    use std::os::windows::fs::OpenOptionsExt;
    let (temp, db) = database();
    let source = temp.path().join("source.txt");
    fs::write(&source, "source").unwrap();
    let book = add(&db, &source);
    // Others may rename the file meanwhile, but not read it.
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(4)
        .open(&book.file_path)
        .unwrap();
    assert!(db.get(&book.id).unwrap().file_missing);
    let (outcome, again) =
        import::pipeline::item(&db, &mut Journal::load(&db).unwrap(), &source).unwrap();
    assert_eq!(outcome, ImportOutcome::Duplicate);
    assert!(!again.unwrap().file_missing);
    assert_eq!(fs::read(&book.file_path).unwrap(), b"source");
    drop(held);
    let names = names(&db.library_dir());
    let aside = names.iter().find(|n| n.contains(".bak-")).unwrap();
    assert_eq!(fs::read(db.library_dir().join(aside)).unwrap(), b"source");
}
#[test]
fn books_left_by_a_lost_profile_can_be_imported_again() {
    let (temp, db) = database();
    let source = temp.path().join("source.txt");
    fs::write(&source, "source").unwrap();
    let first = add(&db, &source);
    let profile = Profile::resolve(
        Some(temp.path().join("fresh").into_os_string()),
        || panic!(),
    )
    .unwrap();
    let fresh = Database::open(profile, db.library_dir());
    // A failed import must not take the found copy with it.
    fresh.with(|c| c.execute_batch("CREATE TRIGGER fail_import BEFORE INSERT ON books BEGIN SELECT RAISE(ABORT,'test failure'); END;").map_err(e_reader_lib::db::db_error)).unwrap();
    import::pipeline::item(&fresh, &mut Journal::load(&fresh).unwrap(), &source).unwrap_err();
    assert_eq!(fs::read(&first.file_path).unwrap(), b"source");
    fresh
        .with(|c| {
            c.execute_batch("DROP TRIGGER fail_import")
                .map_err(e_reader_lib::db::db_error)
        })
        .unwrap();
    // Even dropping the library folder's own file works.
    let again = add(&fresh, Path::new(&first.file_path));
    assert_eq!(again.file_path, first.file_path);
    assert_eq!(names(&db.library_dir()), [format!("{}.txt", first.id)]);
}
/// A library whose folder came from a lost profile, with `text` as its only book file.
fn recovered(text: &str) -> (tempfile::TempDir, Database, PathBuf) {
    let (temp, db) = database();
    let id = blake3::hash(text.as_bytes()).to_hex()[..32].to_string();
    fs::create_dir_all(db.library_dir()).unwrap();
    let file = db.library_dir().join(format!("{id}.txt"));
    fs::write(&file, text).unwrap();
    (temp, db, file)
}
#[test]
fn removing_a_recovered_book_leaves_the_file_that_was_added() {
    let (_temp, db, file) = recovered("only copy");
    let book = add(&db, &file);
    let result = db.remove(std::slice::from_ref(&book.id)).unwrap();
    assert_eq!(result.removed_ids, [book.id]);
    assert!(result.file_errors.is_empty());
    assert_eq!(fs::read(&file).unwrap(), b"only copy");
    // The same when the book was added from elsewhere, or by another name of that file.
    let other = db.profile.root.with_file_name("other.txt");
    fs::hard_link(&file, &other).unwrap();
    let book = add(&db, &other);
    db.remove(&[book.id]).unwrap();
    assert_eq!(fs::read(&file).unwrap(), b"only copy");
}
#[test]
fn a_copy_that_folio_made_goes_with_the_book() {
    let (temp, db) = database();
    let source = temp.path().join("source.txt");
    fs::write(&source, "source").unwrap();
    let book = add(&db, &source);
    db.remove(&[book.id]).unwrap();
    assert!(!Path::new(&book.file_path).exists());
    assert!(source.exists());
}
#[test]
fn a_library_file_that_the_user_adds_again_is_no_longer_deleted() {
    let (temp, db) = database();
    let source = temp.path().join("source.txt");
    fs::write(&source, "source").unwrap();
    let book = add(&db, &source);
    let copy = Path::new(&book.file_path);
    let (outcome, _) = import::pipeline::item(&db, &mut Journal::load(&db).unwrap(), copy).unwrap();
    assert_eq!(outcome, ImportOutcome::Duplicate);
    db.remove(&[book.id]).unwrap();
    assert!(copy.exists());
}
#[test]
fn a_truncated_copy_is_reported_and_importing_the_book_again_repairs_it() {
    let (temp, db) = database();
    let source = temp.path().join("source.txt");
    fs::write(&source, "a complete book").unwrap();
    let book = add(&db, &source);
    // The second damage keeps the length, so only the content gives it away.
    for (damaged, missing) in [("a comp", true), ("a complete b\0\0\0", false)] {
        fs::write(&book.file_path, damaged).unwrap();
        assert_eq!(db.get(&book.id).unwrap().file_missing, missing);
        let (outcome, restored) =
            import::pipeline::item(&db, &mut Journal::load(&db).unwrap(), &source).unwrap();
        assert_eq!(outcome, ImportOutcome::Duplicate);
        assert!(!restored.unwrap().file_missing);
        assert_eq!(fs::read(&book.file_path).unwrap(), b"a complete book");
        assert!(
            names(&db.library_dir()).iter().any(|name| {
                fs::read(db.library_dir().join(name)).unwrap() == damaged.as_bytes()
            })
        );
    }
}
#[test]
fn imported_assets_are_readable_but_settings_db_and_originals_stay_denied() {
    let (temp, db) = database();
    let app = tauri::test::mock_app();
    let scope =
        tauri::scope::fs::Scope::new(&app, &tauri::utils::config::FsScope::AllowedPaths(vec![]))
            .unwrap();
    let source = temp.path().join("source.epub");
    epub(
        &source,
        "",
        r#"<item id="c" href="cover.png" properties="cover-image"/>"#,
        true,
        None,
    );
    let b = add(&db, &source);
    assert!(!scope.is_allowed(&b.file_path));
    db.managed_path(Path::new(&b.file_path)).unwrap();
    scope.allow_file(&b.file_path).unwrap();
    assert!(scope.is_allowed(&b.file_path));
    let cover = b.cover_path.unwrap();
    db.managed_path(Path::new(&cover)).unwrap();
    scope.allow_file(&cover).unwrap();
    assert!(scope.is_allowed(cover));
    assert!(!scope.is_allowed(source));
    assert!(!scope.is_allowed(&db.profile.root));
    assert!(!scope.is_allowed(&db.profile.settings));
    assert!(!scope.is_allowed(&db.profile.database));
    assert!(!scope.is_allowed(db.profile.root.join("import-journal.json")));
}
#[test]
fn bad_queue_arguments_and_newer_database_emit_no_events() {
    let (temp, db) = database();
    let p = db.profile.clone();
    drop(db);
    rusqlite::Connection::open(&p.database)
        .unwrap()
        .execute_batch("PRAGMA user_version=42")
        .unwrap();
    let db = Database::open(p.clone(), p.root.join("library"));
    let (tx, rx) = mpsc::channel();
    let library = Library::start(db, move |e| tx.send(e).unwrap());
    let source = temp
        .path()
        .join("source.txt")
        .to_string_lossy()
        .into_owned();
    for (id, paths) in [
        ("", vec![source.clone()]),
        ("bad id", vec![source.clone()]),
        ("okay", vec![]),
        ("okay", vec!["relative.txt".into()]),
    ] {
        assert_eq!(
            library.enqueue(id.into(), paths).unwrap_err().code,
            ErrorCode::InvalidArgument
        );
    }
    assert_eq!(
        library
            .enqueue("okay".into(), vec![source])
            .unwrap_err()
            .code,
        ErrorCode::DbVersionUnsupported
    );
    assert!(rx.try_recv().is_err());
}
#[test]
fn oversized_opf_is_bounded_before_expansion() {
    let (temp, db) = database();
    let source = temp.path().join("oversize.epub");
    let mut writer = ZipWriter::new(File::create(&source).unwrap());
    writer
        .start_file("META-INF/container.xml", SimpleFileOptions::default())
        .unwrap();
    writer
        .write_all(br#"<container><rootfile full-path="book.opf"/></container>"#)
        .unwrap();
    writer
        .start_file("book.opf", SimpleFileOptions::default())
        .unwrap();
    writer.write_all(&vec![b'x'; 4 * 1024 * 1024 + 1]).unwrap();
    writer.finish().unwrap();
    assert_eq!(
        import::pipeline::item(&db, &mut Journal::load(&db).unwrap(), &source)
            .unwrap_err()
            .code,
        ErrorCode::EpubInvalid
    );
    assert!(db.list().unwrap().is_empty());
}
#[cfg(windows)]
#[test]
fn folder_walk_does_not_follow_junctions() {
    use std::os::windows::process::CommandExt;
    let (temp, db) = database();
    let input = temp.path().join("input");
    let outside = temp.path().join("outside");
    fs::create_dir(&input).unwrap();
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("secret.txt"), "secret").unwrap();
    let link = input.join("junction");
    let output=std::process::Command::new("powershell.exe").args(["-NoProfile","-NonInteractive","-Command","New-Item -ItemType Junction -Path $env:E_READER_TEST_LINK -Target $env:E_READER_TEST_TARGET | Out-Null"]).env("E_READER_TEST_LINK",&link).env("E_READER_TEST_TARGET",&outside).creation_flags(0x08000000).output().unwrap();
    assert!(output.status.success());
    let events = job(
        &db,
        vec![
            input.to_string_lossy().into_owned(),
            link.to_string_lossy().into_owned(),
        ],
    );
    let ImportEvent::Done(done) = events.last().unwrap() else {
        panic!()
    };
    // The junction found inside the folder is skipped, the one the user named is reported.
    assert_eq!((done.total, done.added), (1, 0));
    assert_eq!(done.failed[0].error.code, ErrorCode::IoError);
    assert!(outside.join("secret.txt").exists());
}

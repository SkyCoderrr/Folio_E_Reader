use crate::{
    contract::*,
    db::Database,
    import::FileAccess,
    profile::{Profile, within},
    settings::LoadedSettings,
    storage::{atomic_write, holds_book, io_error, rename_new},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs, io,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

/// A move that has not finished. Saved before the first book moves, so that a quit, a crash
/// or an unplugged drive never leaves books behind in the old folder for good.
#[derive(Serialize, Deserialize)]
struct PendingMove {
    from: PathBuf,
    to: PathBuf,
}
fn pending_path(profile: &Profile) -> PathBuf {
    profile.root.join("folder-move.json")
}
fn save_pending(profile: &Profile, pending: &PendingMove) -> Result<(), AppError> {
    atomic_write(
        &pending_path(profile),
        &serde_json::to_value(pending).map_err(io_error)?,
    )
}
fn load_pending(profile: &Profile) -> Option<PendingMove> {
    let bytes = fs::read(pending_path(profile)).ok()?;
    serde_json::from_slice(&bytes)
        .inspect_err(|e| log::warn!("Unreadable folder move record: {e}"))
        .ok()
}
fn clear_pending(profile: &Profile) {
    if let Err(e) = fs::remove_file(pending_path(profile))
        && e.kind() != io::ErrorKind::NotFound
    {
        log::warn!("folder move record: {e}");
    }
}

/// Called only under Library::with_idle, so imports, readers and removal see one root.
pub fn change(
    profile: &Profile,
    db: &Database,
    settings: &mut LoadedSettings,
    path: Option<&str>,
    move_files: bool,
    default: &Path,
) -> Result<LibrarySetFolderResult, AppError> {
    change_with_commit(
        profile,
        db,
        settings,
        path,
        move_files,
        default,
        |candidate| candidate.write(&profile.settings),
    )
}
/// The commit callback runs before file moves; it merges only the managed folder fields.
pub fn change_with_commit(
    profile: &Profile,
    db: &Database,
    settings: &mut LoadedSettings,
    path: Option<&str>,
    move_files: bool,
    default: &Path,
    commit: impl FnOnce(&LoadedSettings) -> Result<(), AppError>,
) -> Result<LibrarySetFolderResult, AppError> {
    let destination = profile.validate_library(path.map(Path::new).unwrap_or(default))?;
    db.available()?;
    let mut result = LibrarySetFolderResult {
        library_dir: destination.to_string_lossy().into_owned(),
        moved: 0,
        failed: Vec::new(),
    };
    let previous = settings.library_dir.clone();
    let same = within(&destination, &previous) && within(&previous, &destination);
    let folder = if within(&destination, default) && within(default, &destination) {
        None
    } else {
        Some(result.library_dir.clone())
    };
    if same && settings.effective.library.folder == folder {
        return Ok(result);
    }
    let books = db.list()?;
    let invalid = |error: io::Error| {
        AppError::new(ErrorCode::LibraryFolderInvalid, error.to_string())
            .with_details(serde_json::json!({"path":destination,"reason":error.to_string()}))
    };
    fs::create_dir_all(&destination).map_err(invalid)?;
    // Probe without overwriting any existing file, then revalidate before use.
    let probe = destination.join(format!(".ereader-probe-{}", std::process::id()));
    drop(
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&probe)
            .map_err(invalid)?,
    );
    fs::remove_file(&probe).map_err(invalid)?;
    let moving = !same && move_files;
    // Books whose complete copy is already there, for example after a move that failed halfway.
    let mut arrived = HashSet::new();
    if moving {
        for book in &books {
            let target = destination.join(file_name(book));
            if !target.try_exists().map_err(invalid)? {
                continue;
            }
            if !target.is_file() || !holds_book(&target, &book.id).map_err(invalid)? {
                return Err(AppError::new(ErrorCode::LibraryFolderInvalid, "Destination contains a conflicting book file")
                    .with_details(serde_json::json!({"path":destination,"reason":"Destination contains a conflicting book file"})));
            }
            arrived.insert(book.id.clone());
        }
    }
    profile.validate_library(&destination)?;
    let mut candidate = LoadedSettings {
        effective: settings.effective.clone(),
        raw: settings.raw.clone(),
        library_dir: destination.clone(),
    };
    candidate.effective.library.folder = folder;
    let earlier = load_pending(profile);
    if moving {
        save_pending(
            profile,
            &PendingMove {
                from: previous.clone(),
                to: destination.clone(),
            },
        )?;
    }
    // Commit settings before moving: after this point every per-file failure is returned, never a command rejection.
    if let Err(error) = commit(&candidate) {
        if moving {
            match earlier {
                Some(earlier) => save_pending(profile, &earlier)
                    .unwrap_or_else(|e| log::warn!("folder move record: {e}")),
                None => clear_pending(profile),
            }
        }
        return Err(error);
    }
    *settings = candidate;
    db.set_library_dir(destination.clone());
    db.require_existing_library(settings.effective.library.folder.is_some());
    if moving {
        let mut unfinished = false;
        for book in books {
            let source = previous.join(file_name(&book));
            let target = destination.join(file_name(&book));
            let safe = checked(db, &source, &target);
            let moved = if arrived.contains(&book.id) {
                if safe.is_ok() {
                    discard(&source);
                }
                Ok(())
            } else {
                safe.and_then(|_| {
                    move_book(&source, &target, &book.id, &AtomicBool::new(false)).map_err(io_error)
                })
            };
            match moved {
                Ok(()) => result.moved += 1,
                Err(error) => {
                    unfinished |= retryable(&source);
                    result.failed.push(FileError {
                        book_id: book.id,
                        message: error.message,
                    });
                }
            }
        }
        if !unfinished {
            clear_pending(profile);
        }
    }
    Ok(result)
}

/// Finishes the move of an earlier run. Books stay usable meanwhile: each one is locked only
/// while its own file moves, and a folder change in between makes the rest obsolete.
pub fn resume(db: &Database, access: &FileAccess, closing: &AtomicBool) -> Result<(), AppError> {
    let Some(pending) = load_pending(&db.profile) else {
        return Ok(());
    };
    if db.library_dir() != pending.to {
        clear_pending(&db.profile);
        return Ok(());
    }
    if !pending.to.is_dir() {
        return Ok(());
    }
    let mut unfinished = false;
    for book in db.list()? {
        let source = pending.from.join(file_name(&book));
        let target = pending.to.join(file_name(&book));
        let current = access.with_books(std::slice::from_ref(&book.id), || {
            if db.library_dir() != pending.to || closing.load(Ordering::Acquire) {
                return Ok(false);
            }
            match db.get(&book.id) {
                Err(e) if e.code == ErrorCode::BookNotFound => return Ok(true),
                other => other?,
            };
            if target.is_file() && !source.is_file() {
                return Ok(true);
            }
            if let Err(e) = checked(db, &source, &target)
                .and_then(|_| move_book(&source, &target, &book.id, closing).map_err(io_error))
            {
                log::warn!("resumed move of {}: {e}", book.id);
                unfinished |= retryable(&source);
            }
            Ok(true)
        })?;
        if !current {
            return Ok(());
        }
    }
    if !unfinished {
        clear_pending(&db.profile);
    }
    Ok(())
}

fn file_name(book: &BookRecord) -> &std::ffi::OsStr {
    Path::new(&book.file_path)
        .file_name()
        .expect("validated managed book path")
}
fn staged(target: &Path) -> PathBuf {
    let name = target.file_name().unwrap_or_default().to_string_lossy();
    target.with_file_name(format!(".move-{name}.tmp"))
}
fn checked(db: &Database, source: &Path, target: &Path) -> Result<(), AppError> {
    db.managed_path(source)?;
    db.managed_path(target)?;
    db.managed_path(&staged(target))?;
    Ok(())
}
/// A file still in the old folder, or a drive that may come back with it.
fn retryable(source: &Path) -> bool {
    source.is_file() || !source.parent().is_some_and(Path::is_dir)
}
/// The complete copy is in place, so a leftover original costs only space.
fn discard(source: &Path) {
    if let Err(e) = fs::remove_file(source)
        && e.kind() != io::ErrorKind::NotFound
    {
        log::warn!("moved book left at {}: {e}", source.display());
    }
}

fn move_book(source: &Path, target: &Path, id: &str, stop: &AtomicBool) -> io::Result<()> {
    if target.try_exists()? {
        if !holds_book(target, id)? {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "Destination contains a conflicting book file",
            ));
        }
        discard(source);
        return Ok(());
    }
    match rename_new(source, target) {
        Ok(()) => return Ok(()),
        // The volumes differ, or this run follows a crash and only a staged copy is left.
        #[cfg(windows)]
        Err(e) if e.raw_os_error() != Some(17) && e.kind() != io::ErrorKind::NotFound => {
            return Err(e);
        }
        Err(_) => {}
    }
    copy_across(source, target, id, stop)
}
/// Copies to a temporary name first: the final name only ever holds a complete book, and the
/// source goes last.
fn copy_across(source: &Path, target: &Path, id: &str, stop: &AtomicBool) -> io::Result<()> {
    let stage = staged(target);
    if !(stage.is_file() && holds_book(&stage, id)?) {
        let mut input = fs::File::open(source)?;
        let result = copy(&mut input, &stage, stop);
        if let Err(error) = result {
            let _ = fs::remove_file(&stage);
            return Err(error);
        }
    }
    rename_new(&stage, target)?;
    discard(source);
    Ok(())
}
fn copy(input: &mut fs::File, stage: &Path, stop: &AtomicBool) -> io::Result<()> {
    let size = input.metadata()?.len();
    let mut output = fs::File::create(stage)?;
    // Reserve the space, so a full disk fails at once instead of after a long copy.
    output.set_len(size)?;
    let mut buffer = vec![0; 1024 * 1024];
    let mut copied = 0;
    loop {
        if stop.load(Ordering::Acquire) {
            return Err(io::Error::other("Application is closing"));
        }
        let count = input.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        output.write_all(&buffer[..count])?;
        copied += count as u64;
    }
    if copied != size {
        return Err(io::Error::other("The book changed while it was copied"));
    }
    output.sync_all()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::NewBook;

    fn setup(bytes: &[u8]) -> (tempfile::TempDir, Database, String) {
        let temp = tempfile::tempdir().unwrap();
        let profile = Profile::resolve(
            Some(temp.path().join("profile").into_os_string()),
            || panic!(),
        )
        .unwrap();
        let root = temp.path().join("new");
        fs::create_dir(&root).unwrap();
        let root = crate::profile::canonical(&root).unwrap();
        let db = Database::open(profile, root.clone());
        fs::create_dir(root.with_file_name("old")).unwrap();
        let id = blake3::hash(bytes).to_hex()[..32].to_owned();
        db.insert(&NewBook {
            id: id.clone(),
            format: "txt".into(),
            title: "Book".into(),
            author: None,
            language: None,
            file_name: "book.txt".into(),
            file_size: bytes.len() as u64,
            cover: false,
            metadata: serde_json::json!({}),
        })
        .unwrap();
        (temp, db, id)
    }
    fn paths(db: &Database, id: &str) -> (PathBuf, PathBuf) {
        let new = db.library_dir();
        let name = format!("{id}.txt");
        (new.with_file_name("old").join(&name), new.join(name))
    }
    fn pending(db: &Database) {
        let to = db.library_dir();
        let from = to.with_file_name("old");
        save_pending(&db.profile, &PendingMove { from, to }).unwrap();
    }
    fn run(db: &Database) {
        resume(db, &FileAccess::default(), &AtomicBool::new(false)).unwrap();
    }

    #[test]
    fn a_move_cut_short_by_a_crash_is_finished_at_the_next_start() {
        let bytes = vec![b'a'; 3 * 1024 * 1024];
        let (_temp, db, id) = setup(&bytes);
        let (source, target) = paths(&db, &id);
        fs::write(&source, &bytes).unwrap();
        fs::write(staged(&target), &bytes[..1000]).unwrap();
        pending(&db);
        assert!(db.get(&id).unwrap().file_missing);
        run(&db);
        assert_eq!(fs::read(&target).unwrap(), bytes);
        assert!(!source.exists());
        assert!(!db.get(&id).unwrap().file_missing);
        assert!(!pending_path(&db.profile).exists());
    }
    #[test]
    fn a_complete_staged_copy_without_a_source_is_published_not_deleted() {
        let (_temp, db, id) = setup(b"only copy");
        let (_, target) = paths(&db, &id);
        fs::write(staged(&target), "only copy").unwrap();
        pending(&db);
        run(&db);
        assert_eq!(fs::read(&target).unwrap(), b"only copy");
        assert!(!staged(&target).exists());
    }
    #[test]
    fn copying_across_volumes_never_shows_a_partial_book() {
        let bytes = vec![b'b'; 3 * 1024 * 1024];
        let (_temp, db, id) = setup(&bytes);
        let (source, target) = paths(&db, &id);
        fs::write(&source, &bytes).unwrap();
        copy_across(&source, &target, &id, &AtomicBool::new(true)).unwrap_err();
        assert!(source.exists() && !target.exists() && !staged(&target).exists());
        copy_across(&source, &target, &id, &AtomicBool::new(false)).unwrap();
        assert_eq!(fs::read(&target).unwrap(), bytes);
        assert!(!source.exists() && !staged(&target).exists());
    }
    #[test]
    fn an_unreachable_old_folder_keeps_the_record_and_a_newer_choice_drops_it() {
        let (_temp, db, id) = setup(b"book");
        let (source, target) = paths(&db, &id);
        fs::remove_dir(source.parent().unwrap()).unwrap();
        pending(&db);
        run(&db);
        assert!(pending_path(&db.profile).exists());
        fs::create_dir(source.parent().unwrap()).unwrap();
        fs::write(&source, "book").unwrap();
        db.set_library_dir(target.parent().unwrap().with_file_name("other"));
        run(&db);
        assert!(source.exists() && !pending_path(&db.profile).exists());
    }
}

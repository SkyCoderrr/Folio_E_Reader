//! Moving the books of the library to another folder, one at a time, so that an interruption at
//! any point loses nothing and the rest can be moved later.
use super::same_path;
use crate::{
    contract::*,
    db::Database,
    import::FileAccess,
    profile::Profile,
    storage::{atomic_write, holds_book, io_error, rename_new},
};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

/// A move that has not finished. Saved before the first book moves, so that a quit, a crash
/// or an unplugged drive never leaves books behind in an old folder for good.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub(super) struct Pending {
    /// Every folder that may still hold books, the latest first: choosing a third folder
    /// before the first move is complete leaves books in two places.
    pub from: Vec<PathBuf>,
    pub to: PathBuf,
}
impl Pending {
    fn path(profile: &Profile) -> PathBuf {
        profile.root.join("folder-move.json")
    }
    pub fn save(&self, profile: &Profile) -> Result<(), AppError> {
        atomic_write(
            &Self::path(profile),
            &serde_json::to_value(self).map_err(io_error)?,
        )
    }
    pub fn load(profile: &Profile) -> Option<Self> {
        let bytes = fs::read(Self::path(profile)).ok()?;
        serde_json::from_slice(&bytes)
            .inspect_err(|e| log::warn!("Unreadable folder move record: {e}"))
            .ok()
    }
    pub fn clear(profile: &Profile) {
        if let Err(e) = fs::remove_file(Self::path(profile))
            && e.kind() != io::ErrorKind::NotFound
        {
            log::warn!("folder move record: {e}");
        }
    }
    /// What the record asks for while `library` is in use. A quit just before the new folder
    /// was saved leaves one of the old folders in use; the others then still belong there.
    /// None while the user has settled on a folder that this move is not about.
    fn active(mut self, library: &Path) -> Option<Self> {
        if !same_path(&self.to, library) && !self.from.iter().any(|f| same_path(f, library)) {
            return None;
        }
        self.from.retain(|folder| !same_path(folder, library));
        self.to = library.to_owned();
        Some(self)
    }
}

/// Finishes the move of an earlier run. Books stay usable meanwhile: each one is locked only
/// while its own file moves, and a folder change in between makes the rest obsolete.
/// Sets `changed` when a book arrived in the library folder, also if a later one fails.
pub fn resume(
    db: &Database,
    access: &FileAccess,
    closing: &AtomicBool,
    changed: &mut bool,
) -> Result<(), AppError> {
    let Some(record) = Pending::load(&db.profile) else {
        return Ok(());
    };
    let Some(pending) = record.clone().active(&db.library_dir()) else {
        return Ok(());
    };
    if !pending.to.is_dir() {
        return Ok(());
    }
    let mut unfinished = false;
    for book in db.list()? {
        let target = pending.to.join(file_name(&book));
        let current = access.with_books(std::slice::from_ref(&book.id), || {
            if db.library_dir() != pending.to || closing.load(Ordering::Acquire) {
                return Ok(false);
            }
            match db.get(&book.id) {
                Err(e) if e.code == ErrorCode::BookNotFound => return Ok(true),
                other => other?,
            };
            let waiting = !target.exists();
            if let Err(e) = settle(db, &pending.from, &target, &book.id, false, closing) {
                log::warn!("resumed move of {}: {e}", book.id);
            }
            *changed |= waiting && target.exists();
            unfinished |= remains(&pending.from, &target);
            Ok(true)
        })?;
        if !current {
            return Ok(());
        }
    }
    if !unfinished {
        // Under the folder lock: a folder change may have written its own record by now.
        access.with_books(&[], || {
            if Pending::load(&db.profile).as_ref() == Some(&record) {
                Pending::clear(&db.profile);
            }
            Ok(())
        })?;
    }
    Ok(())
}

/// A book that still waits in an old folder is not missing: opening it moves it first.
pub(crate) fn unmark_waiting(db: &Database, books: &mut [BookRecord]) {
    if books.iter().all(|book| !book.file_missing) {
        return;
    }
    let Some(pending) = Pending::load(&db.profile).and_then(|p| p.active(&db.library_dir())) else {
        return;
    };
    if !pending.to.is_dir() {
        return;
    }
    for book in books.iter_mut().filter(|book| book.file_missing) {
        let target = Path::new(&book.file_path);
        book.file_missing = target.exists()
            || !copies(&pending.from, target).iter().any(|copy| {
                !is_staged(copy) && fs::metadata(copy).is_ok_and(|m| m.len() >= book.file_size)
            });
    }
}
/// Moves one waiting book now. The caller holds its file lock.
pub(crate) fn fetch(db: &Database, book: &BookRecord) -> Result<(), AppError> {
    let target = Path::new(&book.file_path);
    match Pending::load(&db.profile).and_then(|p| p.active(&db.library_dir())) {
        Some(pending) if !target.exists() => settle(
            db,
            &pending.from,
            target,
            &book.id,
            false,
            &AtomicBool::new(false),
        ),
        _ => Ok(()),
    }
}
/// Copies of a book outside its place in the library that an unfinished move left behind, and
/// the old folders that cannot be searched now.
pub(crate) fn leftovers(profile: &Profile, book: &BookRecord) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let Some(pending) = Pending::load(profile) else {
        return Default::default();
    };
    let (reachable, gone): (Vec<_>, Vec<_>) = pending.from.into_iter().partition(|f| f.is_dir());
    let mut files: Vec<_> = reachable
        .iter()
        .map(|folder| folder.join(file_name(book)))
        .flat_map(|path| [staged(&path), path])
        .collect();
    files.push(staged(&pending.to.join(file_name(book))));
    files.retain(|path| path.is_file());
    (files, gone)
}

pub(super) fn file_name(book: &BookRecord) -> &std::ffi::OsStr {
    Path::new(&book.file_path)
        .file_name()
        .expect("validated managed book path")
}
fn staged(target: &Path) -> PathBuf {
    let name = target.file_name().unwrap_or_default().to_string_lossy();
    target.with_file_name(format!(".move-{name}.tmp"))
}
fn is_staged(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|name| name.to_string_lossy().starts_with(".move-"))
}
/// The files of one book in the old folders, including what an interrupted copy left there.
fn copies(from: &[PathBuf], target: &Path) -> Vec<PathBuf> {
    let arrived = target.exists();
    from.iter()
        .map(|folder| folder.join(target.file_name().unwrap_or_default()))
        .flat_map(|path| [path.clone(), staged(&path)])
        .filter(|path| path.is_file() && (!arrived || distinct(path, target)))
        .collect()
}
/// Whether an old folder still has the book, or is on a drive that may come back with it.
pub(super) fn remains(from: &[PathBuf], target: &Path) -> bool {
    !copies(from, target).is_empty()
        || !target.is_file() && from.iter().any(|folder| !folder.is_dir())
}

/// Brings a book to `target` from the first old folder that has it intact, then deletes what
/// the old folders still hold of it. `verified`: the target is known to be a complete copy.
pub(super) fn settle(
    db: &Database,
    from: &[PathBuf],
    target: &Path,
    id: &str,
    verified: bool,
    stop: &AtomicBool,
) -> Result<(), AppError> {
    let stage = staged(target);
    let copies = copies(from, target);
    for path in copies.iter().chain([&stage]).map(PathBuf::as_path) {
        db.managed_path(path)?;
    }
    db.managed_path(target)?;
    let arrived = target.try_exists().map_err(io_error)?;
    if arrived && copies.is_empty() {
        return Ok(());
    }
    if !arrived {
        move_book(
            choose(&copies, id).map_err(io_error)?,
            target,
            &stage,
            id,
            stop,
        )
        .map_err(io_error)?;
        // No copy was intact: keep the others, one may be worth more than the one chosen.
        if copies.len() > 1 && !holds_book(target, id).map_err(io_error)? {
            return Ok(());
        }
    } else if !verified && !holds_book(target, id).map_err(io_error)? {
        return Err(io_error("Destination contains a conflicting book file"));
    }
    for copy in &copies {
        discard(copy, target);
    }
    let _ = fs::remove_file(&stage);
    Ok(())
}
/// Prefers a copy whose content is right. A damaged one still moves along when it is all there
/// is, but an interrupted copy never does.
fn choose<'a>(copies: &'a [PathBuf], id: &str) -> io::Result<Option<&'a Path>> {
    if let [only] = copies
        && !is_staged(only)
    {
        return Ok(Some(only));
    }
    for copy in copies {
        if holds_book(copy, id)? {
            return Ok(Some(copy));
        }
    }
    Ok(copies
        .iter()
        .find(|copy| !is_staged(copy))
        .map(PathBuf::as_path))
}
fn move_book(
    source: Option<&Path>,
    target: &Path,
    stage: &Path,
    id: &str,
    stop: &AtomicBool,
) -> io::Result<()> {
    let Some(source) = source else {
        // After a crash the copy next to the target can be the only one left.
        if stage.is_file() && holds_book(stage, id)? {
            return rename_new(stage, target);
        }
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "The book file was not found",
        ));
    };
    match rename_new(source, target) {
        Ok(()) => return Ok(()),
        // Only a move to another volume needs a copy.
        #[cfg(windows)]
        Err(e) if e.raw_os_error() != Some(17) => return Err(e),
        Err(_) => {}
    }
    copy_across(source, target, stage, id, stop)
}
/// Copies to a temporary name first: the final name only ever holds a complete book. The
/// caller deletes the source.
fn copy_across(
    source: &Path,
    target: &Path,
    stage: &Path,
    id: &str,
    stop: &AtomicBool,
) -> io::Result<()> {
    if !(stage.is_file() && holds_book(stage, id)?) {
        let mut input = fs::File::open(source)?;
        if let Err(error) = copy(&mut input, stage, stop) {
            let _ = fs::remove_file(stage);
            return Err(error);
        }
    }
    rename_new(stage, target)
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

/// The complete copy is in place, so a leftover original costs only space.
fn discard(source: &Path, target: &Path) {
    if source.exists()
        && distinct(source, target)
        && let Err(e) = fs::remove_file(source)
    {
        log::warn!("moved book left at {}: {e}", source.display());
    }
}
/// Two paths can name one file, for example through a server name and its address. Nothing is
/// deleted unless the system says that another file remains.
fn distinct(a: &Path, b: &Path) -> bool {
    matches!((identity(a), identity(b)), (Ok(a), Ok(b)) if a != b)
}
#[cfg(windows)]
fn identity(path: &Path) -> io::Result<(u32, u64)> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle},
    };
    // No access rights: only the attributes are read, so a file in use can be asked too.
    let file = fs::OpenOptions::new().access_mode(0).open(path)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
        .map_err(io::Error::other)?;
    Ok((
        info.dwVolumeSerialNumber,
        u64::from(info.nFileIndexHigh) << 32 | u64::from(info.nFileIndexLow),
    ))
}
#[cfg(not(windows))]
fn identity(path: &Path) -> io::Result<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    fs::metadata(path).map(|m| (m.dev(), m.ino()))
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
        let from = vec![to.with_file_name("old")];
        Pending { from, to }.save(&db.profile).unwrap();
    }
    fn run(db: &Database) {
        resume(
            db,
            &FileAccess::default(),
            &AtomicBool::new(false),
            &mut false,
        )
        .unwrap();
    }

    #[test]
    fn a_move_cut_short_by_a_crash_is_finished_at_the_next_start() {
        let bytes = vec![b'a'; 3 * 1024 * 1024];
        let (_temp, db, id) = setup(&bytes);
        let (source, target) = paths(&db, &id);
        fs::write(&source, &bytes).unwrap();
        fs::write(staged(&target), &bytes[..1000]).unwrap();
        pending(&db);
        run(&db);
        assert_eq!(fs::read(&target).unwrap(), bytes);
        assert!(!source.exists());
        assert!(!db.get(&id).unwrap().file_missing);
        assert!(!Pending::path(&db.profile).exists());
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
        let stage = staged(&target);
        fs::write(&source, &bytes).unwrap();
        copy_across(&source, &target, &stage, &id, &AtomicBool::new(true)).unwrap_err();
        assert!(source.exists() && !target.exists() && !stage.exists());
        copy_across(&source, &target, &stage, &id, &AtomicBool::new(false)).unwrap();
        assert_eq!(fs::read(&target).unwrap(), bytes);
        assert!(source.exists() && !stage.exists());
    }
    #[test]
    fn the_record_outlives_an_unreachable_old_folder_and_a_detour() {
        let (_temp, db, id) = setup(b"book");
        let (source, target) = paths(&db, &id);
        fs::remove_dir(source.parent().unwrap()).unwrap();
        pending(&db);
        run(&db);
        assert!(Pending::path(&db.profile).exists());
        fs::create_dir(source.parent().unwrap()).unwrap();
        fs::write(&source, "book").unwrap();
        // The user chose another folder without moving books, so nothing moves there.
        let library = db.library_dir();
        db.set_library_dir(library.with_file_name("other"));
        run(&db);
        assert!(source.exists() && db.get(&id).unwrap().file_missing);
        db.set_library_dir(library);
        run(&db);
        assert!(target.exists() && !source.exists());
        assert!(!Pending::path(&db.profile).exists());
    }
    #[test]
    fn a_waiting_book_is_not_missing_and_opening_moves_it() {
        let (_temp, db, id) = setup(b"book");
        let (source, target) = paths(&db, &id);
        fs::write(&source, "book").unwrap();
        assert!(db.get(&id).unwrap().file_missing);
        pending(&db);
        assert!(!db.get(&id).unwrap().file_missing);
        assert!(!db.list().unwrap()[0].file_missing);
        assert!(!db.open_book(&id).unwrap().book.file_missing);
        assert!(target.exists() && !source.exists());
        // A partial copy in the old folder is no book.
        fs::remove_file(&target).unwrap();
        fs::write(&source, "boo").unwrap();
        assert!(db.get(&id).unwrap().file_missing);
    }
    #[test]
    fn a_quit_before_the_new_folder_was_saved_keeps_the_earlier_move() {
        let (_temp, db, id) = setup(b"book");
        let (source, target) = paths(&db, &id);
        fs::write(&source, "book").unwrap();
        let library = db.library_dir();
        Pending {
            from: vec![library.clone(), library.with_file_name("old")],
            to: library.with_file_name("third"),
        }
        .save(&db.profile)
        .unwrap();
        run(&db);
        assert!(target.exists() && !source.exists());
        assert!(!Pending::path(&db.profile).exists());
    }
    #[test]
    fn one_file_under_two_names_is_never_deleted_as_a_leftover() {
        let (_temp, db, id) = setup(b"book");
        let (source, target) = paths(&db, &id);
        fs::write(&target, "book").unwrap();
        fs::hard_link(&target, &source).unwrap();
        assert!(!distinct(&source, &target));
        let from = [source.parent().unwrap().to_owned()];
        settle(&db, &from, &target, &id, true, &AtomicBool::new(false)).unwrap();
        discard(&source, &target);
        assert!(source.exists() && target.exists());
        assert!(!remains(&from, &target));
        // A real second copy is.
        fs::remove_file(&source).unwrap();
        fs::write(&source, "book").unwrap();
        assert!(distinct(&source, &target) && remains(&from, &target));
        settle(&db, &from, &target, &id, false, &AtomicBool::new(false)).unwrap();
        assert!(!source.exists() && target.exists());
    }
    #[test]
    fn a_damaged_or_partial_copy_loses_to_an_intact_one() {
        let (temp, db, id) = setup(b"book");
        let (source, target) = paths(&db, &id);
        let (first, older) = (
            source.parent().unwrap().to_owned(),
            source.parent().unwrap().with_file_name("older"),
        );
        fs::create_dir(&older).unwrap();
        fs::write(&source, "bo").unwrap();
        fs::write(staged(&source), "boo").unwrap();
        let intact = older.join(source.file_name().unwrap());
        fs::write(&intact, "book").unwrap();
        let from = [first.clone(), older];
        settle(&db, &from, &target, &id, false, &AtomicBool::new(false)).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"book");
        assert_eq!(fs::read_dir(&first).unwrap().count(), 0);
        assert!(!intact.exists());
        // An interrupted copy alone is never published.
        fs::remove_file(&target).unwrap();
        fs::write(staged(&source), "boo").unwrap();
        settle(&db, &from, &target, &id, false, &AtomicBool::new(false)).unwrap_err();
        assert!(!target.exists() && temp.path().exists());
    }
    #[test]
    fn removing_a_waiting_book_deletes_it_from_the_old_folder() {
        let (_temp, db, id) = setup(b"book");
        let (source, target) = paths(&db, &id);
        for file in [&source, &staged(&source), &staged(&target)] {
            fs::write(file, "book").unwrap();
        }
        let neighbour = source.with_file_name("notes.txt");
        fs::write(&neighbour, "mine").unwrap();
        pending(&db);
        let result = db.remove(std::slice::from_ref(&id)).unwrap();
        assert!(result.file_errors.is_empty());
        assert!(!source.exists() && !staged(&source).exists() && !staged(&target).exists());
        assert!(neighbour.exists());
    }
    #[test]
    fn removing_a_book_reports_an_old_folder_it_cannot_reach() {
        let (_temp, db, id) = setup(b"book");
        let (source, _) = paths(&db, &id);
        fs::remove_dir(source.parent().unwrap()).unwrap();
        pending(&db);
        let result = db.remove(std::slice::from_ref(&id)).unwrap();
        assert_eq!(result.removed_ids, [id]);
        assert_eq!(result.file_errors.len(), 1);
    }
}

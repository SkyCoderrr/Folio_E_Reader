mod moves;
use crate::{
    contract::*,
    db::Database,
    profile::{Profile, within},
    settings::LoadedSettings,
    storage::holds_book,
};
pub use moves::resume;
use moves::{Pending, file_name, remains, settle};
pub(crate) use moves::{fetch, leftovers, unmark_waiting};
use std::{collections::HashSet, fs, io, path::Path, sync::atomic::AtomicBool};

/// Whether two paths are spelled alike. Different spellings may still lead to one folder.
fn same_path(a: &Path, b: &Path) -> bool {
    within(a, b) && within(b, a)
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
    let same = same_path(&destination, &previous);
    let folder = if same_path(&destination, default) {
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
    // The name is new each time, so that no network cache answers for it.
    let name = format!(".ereader-probe-{}-{}", std::process::id(), crate::db::now());
    let probe = destination.join(&name);
    drop(
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&probe)
            .map_err(invalid)?,
    );
    // One folder can have several names: a server and its address, a mapped drive, a share of
    // this computer. If the probe shows up under the old name, the books are there already.
    let same_folder =
        |folder: &Path| same_path(folder, &destination) || folder.join(&name).exists();
    let renamed = !same && same_folder(&previous);
    let earlier = Pending::load(profile);
    let mut from = vec![previous.clone()];
    for folder in earlier.iter().flat_map(|earlier| &earlier.from) {
        if !from.iter().any(|known| same_path(known, folder)) {
            from.push(folder.clone());
        }
    }
    from.retain(|folder| !same_folder(folder));
    fs::remove_file(&probe).map_err(invalid)?;
    let moving = !same && !renamed && move_files;
    // Books left by an unfinished move follow the library, also when only its name changes.
    let pending = (moving
        || renamed
            && !from.is_empty()
            && earlier
                .as_ref()
                .is_some_and(|e| same_path(&e.to, &previous)))
    .then(|| Pending {
        from: from.clone(),
        to: destination.clone(),
    });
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
    if let Some(pending) = &pending {
        pending.save(profile)?;
    }
    // Commit settings before moving: after this point every per-file failure is returned, never a command rejection.
    if let Err(error) = commit(&candidate) {
        if pending.is_some() {
            match earlier {
                Some(earlier) => earlier
                    .save(profile)
                    .unwrap_or_else(|e| log::warn!("folder move record: {e}")),
                None => Pending::clear(profile),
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
            let target = destination.join(file_name(&book));
            let verified = arrived.contains(&book.id);
            let stop = AtomicBool::new(false);
            match settle(db, &from, &target, &book.id, verified, &stop) {
                Ok(()) => result.moved += 1,
                Err(error) => result.failed.push(FileError {
                    book_id: book.id,
                    message: error.message,
                }),
            }
            unfinished |= remains(&from, &target);
        }
        if !unfinished {
            Pending::clear(profile);
        }
    }
    Ok(result)
}

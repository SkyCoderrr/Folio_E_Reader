mod moves;
use crate::{
    contract::*,
    db::Database,
    profile::{Profile, within},
    settings::LoadedSettings,
    storage::holds_book,
};
pub use moves::resume;
use moves::{Old, Pending, Rights, file_name, remains, settle};
pub(crate) use moves::{fetch, leftovers, unmark_waiting};
use std::{collections::HashSet, fs, io, path::Path, sync::atomic::AtomicBool};

/// Whether two paths are spelled alike. Different spellings may still lead to one folder.
pub(crate) fn same_path(a: &Path, b: &Path) -> bool {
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
    let stored = Pending::load(profile);
    // Once the user has left the books of an earlier move where they were, a move between other
    // folders is not about them. Back in one of its folders, that move goes on (see `resume`).
    let earlier = stored
        .as_ref()
        .filter(|e| e.covers(&previous) || e.covers(&destination));
    let mut from = vec![previous.clone()];
    for folder in earlier.iter().flat_map(|earlier| &earlier.from) {
        if !from.iter().any(|known| same_path(known, folder)) {
            from.push(folder.clone());
        }
    }
    // Also shows that the folder can be written. It is validated again before it is used.
    let from = Old::look(&from, &destination).map_err(invalid)?.folders;
    // Another name of the folder in use: the books are there already.
    let renamed = !same && !from.contains(&previous);
    let moving = !same && !renamed && move_files;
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
    // Only a move between these two folders makes such a copy Folio's own, with a leftover in
    // the old folder. Any other may come from software that keeps both folders the same.
    let between = earlier.filter(|e| e.covers(&previous) && e.covers(&destination));
    // What an earlier move had to leave alone stays so: its folder can still be in `from`.
    let mut kept: Vec<_> = earlier.iter().flat_map(|e| e.kept.clone()).collect();
    if moving && between.is_none() {
        kept.extend(arrived.iter().cloned());
        kept.sort();
        kept.dedup();
    }
    // Books left by an unfinished move follow the library, also when only its name changes.
    let pending = (moving
        || renamed && !from.is_empty() && earlier.is_some_and(|e| same_path(&e.to, &previous)))
    .then(|| Pending {
        from: from.clone(),
        to: destination.clone(),
        kept: kept.clone(),
    });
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
            match &stored {
                Some(stored) => stored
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
    if renamed {
        for book in &books {
            let name = file_name(book);
            let carried = db.own_files(&book.id).and_then(|mut own| {
                if own.has(&previous.join(name)) {
                    own.drop(&previous.join(name));
                    own.add(&destination.join(name));
                    db.set_own_files(&book.id, &own)?;
                }
                Ok(())
            });
            if let Err(e) = carried {
                log::warn!("files of {}: {e}", book.id);
            }
        }
    }
    if moving {
        // Again, right before anything is deleted: a folder may have come back meanwhile.
        let old = Old::look(&from, &destination).unwrap_or_else(|e| {
            log::warn!("old library folders cannot be checked: {e}");
            Old::unknown(from)
        });
        let mut unfinished = false;
        for book in books {
            if kept.contains(&book.id) && arrived.contains(&book.id) {
                result.moved += 1;
                continue;
            }
            let target = destination.join(file_name(&book));
            let verified = arrived.contains(&book.id);
            let stop = AtomicBool::new(false);
            let rights = Rights::of(db, &book.id, &kept).inspect_err(|_| unfinished = true);
            let settled = rights.and_then(|rights| {
                let settled = settle(db, &old, &target, &book.id, &rights, verified, &stop);
                unfinished |= remains(&old, &target, &rights);
                settled
            });
            match settled {
                Ok(()) => result.moved += 1,
                Err(error) => result.failed.push(FileError {
                    book_id: book.id,
                    message: error.message,
                }),
            }
        }
        if !unfinished {
            Pending::clear(profile);
        }
    }
    Ok(result)
}

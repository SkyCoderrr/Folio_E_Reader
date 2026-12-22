use super::{FileAccess, epub_meta, journal::Journal};
use crate::{
    contract::*,
    db::{Database, db_error},
};
use image::{ImageReader, imageops::FilterType};
use std::{
    fs::OpenOptions,
    io::{Cursor, Write},
    path::Path,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

/// Raise this when the search in epub_meta::covers learns new places to look: books without a
/// cover are then searched once more.
pub const SCAN_VERSION: i64 = 1;

/// Stores a thumbnail of the first declared cover that decodes. Ok(false) means no cover.
pub fn extract(epub: &Path, target: &Path) -> Result<bool, String> {
    let mut last = None;
    for bytes in epub_meta::covers(epub).map_err(|e| e.message)? {
        match write(&bytes, target) {
            Ok(()) => return Ok(true),
            Err(e) => last = Some(e),
        }
    }
    last.map_or(Ok(false), Err)
}

/// Looks again for covers of books imported before the search knew their kind of declaration.
/// Sets `changed` when a book gained a cover.
pub fn refresh(
    db: &Database,
    access: &FileAccess,
    journal: &Mutex<Journal>,
    closing: &AtomicBool,
    changed: &mut bool,
) -> Result<(), AppError> {
    for id in db.books_without_cover(SCAN_VERSION)? {
        if closing.load(Ordering::Acquire) {
            return Ok(());
        }
        // Lock order: folder, journal, book. An import holds the journal when it takes a book.
        access.with_books(&[], || {
            let mut journal = journal.lock().unwrap_or_else(|e| e.into_inner());
            let lock = access.book(&id)?;
            let _guard = lock.lock().map_err(db_error)?;
            match db.get(&id) {
                Ok(book) if !book.file_missing && downloaded(Path::new(&book.file_path)) => {
                    refresh_one(db, &mut journal, &id, Path::new(&book.file_path), changed)
                }
                // Try again at a start when the file is there.
                Ok(_) => Ok(()),
                Err(e) if e.code == ErrorCode::BookNotFound => Ok(()),
                Err(e) => Err(e),
            }
        })?;
    }
    Ok(())
}
/// OneDrive fetches an online-only file as soon as it is read. A thumbnail is not worth
/// downloading the library for.
fn downloaded(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const OFFLINE_OR_RECALL: u32 = 0x1000 | 0x4_0000 | 0x40_0000;
        std::fs::symlink_metadata(path).is_ok_and(|m| m.file_attributes() & OFFLINE_OR_RECALL == 0)
    }
    #[cfg(not(windows))]
    {
        path.exists()
    }
}
fn refresh_one(
    db: &Database,
    journal: &mut Journal,
    id: &str,
    epub: &Path,
    changed: &mut bool,
) -> Result<(), AppError> {
    let target = db.profile.covers.join(format!("{id}.jpg"));
    std::fs::create_dir_all(&db.profile.covers).map_err(crate::storage::io_error)?;
    db.managed_path(&target)?;
    let _ = std::fs::remove_file(&target);
    journal.claim(db, &target, Some(id), true)?;
    let found = extract(epub, &target).unwrap_or_else(|e| {
        log::warn!("cover {id}: {e}");
        false
    });
    db.set_cover_scan(id, found, SCAN_VERSION)?;
    *changed |= found;
    // Keeps the thumbnail if the row now names it, removes a partial one otherwise.
    journal.reconcile(db)
}

fn write(bytes: &[u8], path: &Path) -> Result<(), String> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().map_err(|e| e.to_string())?;
    let height =
        ((u64::from(image.height()) * 300) / u64::from(image.width())).clamp(1, 8192) as u32;
    let thumb = image
        .resize_exact(300, height, FilterType::Lanczos3)
        .to_rgb8();
    let mut bytes = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 85)
        .encode_image(&thumb)
        .map_err(|e| e.to_string())?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    file.write_all(&bytes)
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())
}

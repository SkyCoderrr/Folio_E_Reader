use crate::{
    contract::{AppError, ErrorCode},
    profile::{canonical_future, is_reparse},
};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

type Update<T> = Box<dyn FnOnce(&mut T) + Send>;
/// One writer owns persistence. Readers only lock an in-memory snapshot; no lock
/// is held while an update validates, writes, fsyncs or renames files.
pub struct SnapshotStore<T> {
    snapshot: std::sync::Arc<std::sync::Mutex<T>>,
    sender: std::sync::mpsc::Sender<Update<T>>,
}
impl<T: Clone + Send + 'static> SnapshotStore<T> {
    pub fn new(initial: T) -> Self {
        let snapshot = std::sync::Arc::new(std::sync::Mutex::new(initial.clone()));
        let (sender, receiver) = std::sync::mpsc::channel::<Update<T>>();
        std::thread::spawn(move || {
            let mut current = initial;
            for update in receiver {
                update(&mut current);
            }
        });
        Self { snapshot, sender }
    }
    pub fn snapshot(&self) -> Result<T, AppError> {
        self.snapshot.lock().map(|v| v.clone()).map_err(io_error)
    }
    /// Called on a blocking worker. Only successful updates publish a snapshot.
    pub fn update<R: Send + 'static>(
        &self,
        operation: impl FnOnce(&mut T) -> Result<R, AppError> + Send + 'static,
    ) -> Result<R, AppError> {
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        let published = self.snapshot.clone();
        self.sender
            .send(Box::new(move |current| {
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    let mut candidate = current.clone();
                    let result = operation(&mut candidate);
                    if result.is_ok() {
                        let snapshot = candidate.clone();
                        *published.lock().unwrap_or_else(|e| e.into_inner()) = snapshot;
                        *current = candidate;
                    }
                    result
                }))
                .unwrap_or_else(|_| {
                    Err(AppError::new(
                        ErrorCode::Internal,
                        "Snapshot update panicked",
                    ))
                });
                let _ = sender.send(result);
            }))
            .map_err(io_error)?;
        receiver.recv().map_err(io_error)?
    }
}
pub fn io_error(error: impl std::fmt::Display) -> AppError {
    AppError::new(ErrorCode::IoError, error.to_string())
}
pub fn atomic_write(path: &Path, value: &serde_json::Value) -> Result<(), AppError> {
    let mut bytes = serde_json::to_vec_pretty(value).map_err(io_error)?;
    bytes.push(b'\n');
    atomic_bytes(path, &bytes)
}
pub(crate) fn atomic_bytes(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    if path.exists() && is_reparse(path)? {
        return Err(io_error("Refusing persistence reparse point"));
    }
    let temporary = path.with_file_name(format!(
        "{}.tmp",
        path.file_name().unwrap().to_string_lossy()
    ));
    if temporary.exists() && is_reparse(&temporary)? {
        return Err(io_error("Refusing temporary reparse point"));
    }
    if canonical_future(path)?.parent() != canonical_future(&temporary)?.parent() {
        return Err(io_error("Atomic write parent mismatch"));
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&temporary)
        .map_err(io_error)?;
    let written = file.write_all(bytes).and_then(|_| file.sync_all());
    drop(file);
    written
        .and_then(|_| replace(&temporary, path))
        .map_err(|e| {
            let _ = fs::remove_file(&temporary);
            io_error(e)
        })
}
/// Rename that takes the place of an existing file in one step. On Windows the call returns only
/// after the new name is on disk.
pub(crate) fn replace(source: &Path, target: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use windows::Win32::Storage::FileSystem::{
            MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
        };
        move_file(
            source,
            target,
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    }
    #[cfg(not(windows))]
    fs::rename(source, target)
}
#[cfg(windows)]
fn move_file(
    source: &Path,
    target: &Path,
    flags: windows::Win32::Storage::FileSystem::MOVE_FILE_FLAGS,
) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{Win32::Storage::FileSystem::MoveFileExW, core::PCWSTR};
    let wide =
        |path: &Path| -> Vec<u16> { path.as_os_str().encode_wide().chain(Some(0)).collect() };
    let (source, target) = (wide(source), wide(target));
    unsafe { MoveFileExW(PCWSTR(source.as_ptr()), PCWSTR(target.as_ptr()), flags) }
        .map_err(|error| std::io::Error::from_raw_os_error(error.code().0 & 0xffff))
}
/// Rename that never replaces an existing file. On Windows the call returns only after the
/// new name is on disk, so the caller may delete another copy next.
pub(crate) fn rename_new(source: &Path, target: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        move_file(
            source,
            target,
            windows::Win32::Storage::FileSystem::MOVEFILE_WRITE_THROUGH,
        )
    }
    #[cfg(not(windows))]
    {
        fs::hard_link(source, target)?;
        fs::remove_file(source)
    }
}
/// Whether the file holds exactly the bytes a book id was made from.
pub(crate) fn holds_book(path: &Path, id: &str) -> std::io::Result<bool> {
    let mut hash = blake3::Hasher::new();
    hash.update_reader(fs::File::open(path)?)?;
    Ok(hash.finalize().to_hex()[..32] == *id)
}
/// A name beside `path` that nothing has yet: `<name>.<label>-<unixMs>`, counted up until free.
pub(crate) fn free_name(path: &Path, label: &str) -> std::io::Result<PathBuf> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let mut stamp = crate::db::now();
    loop {
        let free = path.with_file_name(format!("{name}.{label}-{stamp}"));
        if !free.try_exists()? {
            return Ok(free);
        }
        stamp += 1;
    }
}
/// The files named `<name>.<rest>` beside `path` for which `age` finds an age in `rest`, oldest
/// first.
pub(crate) fn copies<K: Ord>(path: &Path, age: impl Fn(&str) -> Option<K>) -> Vec<PathBuf> {
    let name = format!(
        "{}.",
        path.file_name().unwrap_or_default().to_string_lossy()
    );
    let folder = path.parent().map(fs::read_dir);
    let mut copies: Vec<_> = folder
        .into_iter()
        .flatten()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            Some((
                age(entry.file_name().to_str()?.strip_prefix(&name)?)?,
                entry,
            ))
        })
        .collect();
    copies.sort_by(|a, b| a.0.cmp(&b.0));
    copies.into_iter().map(|(_, entry)| entry.path()).collect()
}
/// Deletes all but the last three of `copies`. One that is in use goes another time.
pub(crate) fn keep_newest<K: Ord>(path: &Path, age: impl Fn(&str) -> Option<K>) {
    let copies = copies(path, age);
    for old in &copies[..copies.len().saturating_sub(3)] {
        if let Err(e) = fs::remove_file(old) {
            log::warn!("old copy {}: {e}", old.display());
        }
    }
}
/// Frees a managed name without losing what is there: a hash-shaped name alone does not
/// prove that Folio wrote the file.
pub(crate) fn set_aside(path: &Path) -> std::io::Result<()> {
    let spare = free_name(path, "bak")?;
    log::warn!("{} set aside as {}", path.display(), spare.display());
    fs::rename(path, spare)
}
/// The same for a file of Folio's own that cannot be read as what it should be.
pub fn quarantine(path: &Path) -> Result<(), AppError> {
    let spare = free_name(path, "corrupt").map_err(io_error)?;
    log::warn!("{} set aside as {}", path.display(), spare.display());
    fs::rename(path, spare).map_err(io_error)
}

#[cfg(test)]
mod snapshot_tests {
    use super::*;
    use std::sync::{Arc, mpsc};
    #[test]
    fn settings_reads_remain_available_and_serial_writes_merge_during_persistence() {
        let temp = tempfile::tempdir().unwrap();
        let profile = crate::profile::Profile::resolve(
            Some(temp.path().join("profile").into_os_string()),
            || panic!(),
        )
        .unwrap();
        let initial = crate::settings::load(&profile, || panic!()).unwrap();
        let store = Arc::new(SnapshotStore::new(initial));
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let first = store.clone();
        let path = profile.settings.clone();
        let a = std::thread::spawn(move || {
            first.update(move |candidate| {
                candidate.effective.stats.enabled = false;
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                candidate.write(&path)
            })
        });
        entered_rx
            .recv_timeout(std::time::Duration::from_secs(20))
            .unwrap();
        let read = store.clone();
        let (read_tx, read_rx) = mpsc::channel();
        let reader = std::thread::spawn(move || {
            read_tx
                .send(read.snapshot().unwrap().effective.stats.enabled)
                .unwrap()
        });
        let during = read_rx.recv_timeout(std::time::Duration::from_millis(1200));
        let second = store.clone();
        let folder = temp.path().join("custom");
        let path = profile.settings.clone();
        let b = std::thread::spawn(move || {
            second.update(move |candidate| {
                candidate.effective.library.folder = Some(folder.to_string_lossy().into_owned());
                candidate.library_dir = folder;
                candidate.write(&path)
            })
        });
        release_tx.send(()).unwrap();
        a.join().unwrap().unwrap();
        b.join().unwrap().unwrap();
        reader.join().unwrap();
        assert!(during.expect("settings read waited for persistence"));
        let live = store.snapshot().unwrap();
        assert!(!live.effective.stats.enabled);
        assert!(live.effective.library.folder.is_some());
        assert_eq!(
            crate::settings::load(&profile, || panic!())
                .unwrap()
                .effective,
            live.effective
        );
    }
    #[test]
    fn a_write_that_fails_leaves_no_temporary_file() {
        let temp = tempfile::tempdir().unwrap();
        // A folder has the name, so the finished file cannot take it.
        let path = temp.path().join("settings.json");
        fs::create_dir(&path).unwrap();
        atomic_write(&path, &serde_json::json!({})).unwrap_err();
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
    }
    #[test]
    fn failed_update_does_not_publish_partial_settings() {
        let store = SnapshotStore::new(serde_json::json!({"saved":1}));
        assert!(
            store
                .update::<()>(|v| {
                    v["saved"] = serde_json::json!(2);
                    Err(io_error("disk failure"))
                })
                .is_err()
        );
        assert_eq!(store.snapshot().unwrap(), serde_json::json!({"saved":1}));
        store
            .update(|v| {
                assert_eq!(v["saved"], 1);
                Ok(())
            })
            .unwrap();
    }
}

#[cfg(test)]
mod panic_tests {
    use super::*;
    #[test]
    fn panicking_update_returns_internal_and_writer_retains_last_good_state() {
        let store = SnapshotStore::new(vec![1]);
        let error = store
            .update::<()>(|candidate| {
                candidate.push(2);
                panic!("regression: update panicked");
            })
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Internal);
        assert_eq!(store.snapshot().unwrap(), [1]);
        store
            .update(|candidate| {
                candidate.push(3);
                Ok(())
            })
            .unwrap();
        assert_eq!(store.snapshot().unwrap(), [1, 3]);
    }
}

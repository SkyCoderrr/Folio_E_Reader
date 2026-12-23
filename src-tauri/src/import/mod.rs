mod access;
pub use access::FileAccess;
mod covers;
pub mod epub_meta;
pub mod journal;
pub mod pipeline;
pub mod txt_title;
pub mod walk;
use crate::{
    contract::*,
    db::{Database, invalid},
};
use std::{
    collections::HashSet,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::Duration,
};

/// How often a running Folio looks whether today has a copy of the library yet.
const COPY_EVERY: Duration = Duration::from_secs(60 * 60);

pub enum ImportEvent {
    Item(Box<ImportItemPayload>),
    Done(ImportDonePayload),
    /// Startup upkeep changed books that may already be listed.
    LibraryChanged,
}
struct Job {
    args: LibraryImportArgs,
    revision: u64,
}
struct Queue {
    sender: mpsc::Sender<Job>,
    accepted: HashSet<String>,
}
pub struct Library {
    pub db: Arc<Database>,
    pub access: Arc<FileAccess>,
    queue: Mutex<Queue>,
    closing: Arc<AtomicBool>,
    startup: Result<(), AppError>,
    pending: Arc<(Mutex<usize>, std::sync::Condvar)>,
    /// The only copy while the library runs: startup repairs save the same file as imports.
    pub(crate) journal: Option<Arc<Mutex<journal::Journal>>>,
}
impl Library {
    pub fn start(db: Database, emit: impl Fn(ImportEvent) + Send + Sync + 'static) -> Self {
        let today = || chrono::Local::now().date_naive();
        Self::start_with(db, emit, COPY_EVERY, today)
    }
    /// `today`: asked for every time the library may need a copy, at the start and then `every` so often.
    fn start_with(
        db: Database,
        emit: impl Fn(ImportEvent) + Send + Sync + 'static,
        every: Duration,
        today: impl Fn() -> chrono::NaiveDate + Send + 'static,
    ) -> Self {
        let emit = Arc::new(emit);
        let db = Arc::new(db);
        let access = Arc::new(FileAccess::default());
        let closing = Arc::new(AtomicBool::new(false));
        let (sender, receiver) = mpsc::channel::<Job>();
        let pending = Arc::new((Mutex::new(0usize), std::sync::Condvar::new()));
        let journal = db
            .available()
            .and_then(|_| journal::Journal::load(&db).map_err(crate::db::db_error));
        let startup = journal.as_ref().map(|_| ()).map_err(Clone::clone);
        if let Err(e) = &startup {
            log::error!("library startup: {e}");
        }
        let journal = journal.ok().map(|journal| Arc::new(Mutex::new(journal)));
        if let Some(journal) = journal.clone() {
            let pending = pending.clone();
            let (db, access, closing) = (db.clone(), access.clone(), closing.clone());
            let emit = emit.clone();
            std::thread::spawn(move || {
                for job in receiver {
                    if closing.load(Ordering::Acquire) {
                        break;
                    }
                    run_accepted_job(
                        &db,
                        &access,
                        &mut journal.lock().unwrap_or_else(|e| e.into_inner()),
                        job.args,
                        job.revision,
                        &*emit,
                        &closing,
                    );
                    let mut count = pending.0.lock().unwrap_or_else(|e| e.into_inner());
                    *count -= 1;
                    pending.1.notify_all();
                }
            });
        }
        // The copy of the day, and repairs left over from earlier runs. They can take minutes, so
        // nothing waits for them.
        {
            let pending = pending.clone();
            let (db, access, closing) = (db.clone(), access.clone(), closing.clone());
            let journal = journal.clone();
            std::thread::spawn(move || {
                if db.available().is_err() {
                    return;
                }
                let database = db.profile.database.clone();
                let copy = || {
                    if let Err(e) = crate::db::backup::daily(&database, today()) {
                        log::error!("copy of the library: {e}");
                    }
                };
                // First, because what follows changes the library, and a move can take long.
                copy();
                let mut changed = false;
                if let Err(e) = crate::library_folder::resume(&db, &access, &closing, &mut changed)
                {
                    log::error!("folder move: {e}");
                }
                if let Some(journal) = journal {
                    let swept = access.with_books(&[], || {
                        journal
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .reconcile_all(&db)
                    });
                    if let Err(e) = swept.and_then(|_| {
                        covers::refresh(&db, &access, &journal, &closing, &mut changed)
                    }) {
                        log::error!("library upkeep: {e}");
                    }
                }
                // Once, after everything: the list may have been read before these changes.
                if changed {
                    emit(ImportEvent::LibraryChanged);
                }
                drop((db, access, emit));
                // Hidden by the boss key or with the computer asleep, Folio can run for days.
                while !closes_within(every, &pending, &closing) {
                    copy();
                }
            });
        }
        Self {
            db,
            access,
            queue: Mutex::new(Queue {
                sender,
                accepted: HashSet::new(),
            }),
            closing,
            startup,
            pending,
            journal,
        }
    }
    /// The caller holds with_idle. Files that cannot be cleaned up now, for example on an
    /// unplugged drive, stay in the journal with their folder and do not block the change.
    pub fn prepare_folder_change(&self) -> Result<(), AppError> {
        self.startup.clone()?;
        if let Some(journal) = &self.journal {
            journal
                .lock()
                .map_err(crate::storage::io_error)?
                .reconcile_all(&self.db)?;
        }
        Ok(())
    }
    /// Block admission of new jobs, drain whole accepted jobs, then exclude conflicting file commands.
    pub fn with_idle<T>(
        &self,
        operation: impl FnOnce() -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let _queue = self.queue.lock().map_err(crate::db::db_error)?;
        self.startup.clone()?;
        if self.closing.load(Ordering::Acquire) {
            return Err(invalid("path", "Application is closing"));
        }
        let count = self.pending.0.lock().map_err(crate::db::db_error)?;
        let count = self
            .pending
            .1
            .wait_while(count, |count| {
                *count > 0 && !self.closing.load(Ordering::Acquire)
            })
            .map_err(crate::db::db_error)?;
        drop(count);
        if self.closing.load(Ordering::Acquire) {
            return Err(invalid("path", "Application is closing"));
        }
        let _root = self.access.root.write().map_err(crate::db::db_error)?;
        operation()
    }
    pub fn close(&self) {
        let _pending = self.pending.0.lock().unwrap_or_else(|e| e.into_inner());
        self.closing.store(true, Ordering::Release);
        self.pending.1.notify_all();
    }
    pub fn remove(&self, ids: &[String]) -> Result<LibraryRemoveResult, AppError> {
        self.access.with_books(ids, || {
            let result = self.db.remove(ids)?;
            // Invalidate even absent ids: an accepted import may still be hashing them.
            self.access.removed(ids)?;
            Ok(result)
        })
    }
    pub fn checkpoint(&self) {
        if let Err(e) = self.db.with(|c| {
            c.execute_batch("PRAGMA wal_checkpoint(PASSIVE)")
                .map_err(crate::db::db_error)
        }) {
            log::error!("shutdown database checkpoint: {e}");
        }
    }
    pub fn enqueue(&self, job_id: String, paths: Vec<String>) -> Result<(), AppError> {
        if job_id.is_empty()
            || job_id.len() > 64
            || !job_id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
        {
            return Err(invalid(
                "jobId",
                "Expected 1..64 ASCII letters, digits, underscores or hyphens",
            ));
        }
        if paths.is_empty()
            || paths.len() > 10000
            || paths
                .iter()
                .any(|p| !std::path::Path::new(p).is_absolute() || p.contains('\0'))
        {
            return Err(invalid("paths", "Expected 1..10000 absolute paths"));
        }
        self.db.available()?;
        if self.db.library_offline() {
            return Err(AppError::new(
                ErrorCode::LibraryFolderInvalid,
                "Library folder is unavailable",
            ));
        }
        self.startup.clone()?;
        let mut queue = self.queue.lock().map_err(crate::db::db_error)?;
        if self.closing.load(Ordering::Acquire) {
            return Err(invalid("jobId", "Application is closing"));
        }
        if queue.accepted.contains(&job_id) {
            return Err(invalid("jobId", "Job id was already accepted"));
        }
        let mut pending = self.pending.0.lock().map_err(crate::db::db_error)?;
        queue
            .sender
            .send(Job {
                args: LibraryImportArgs {
                    job_id: job_id.clone(),
                    paths,
                },
                revision: self.access.revision(),
            })
            .map_err(crate::db::db_error)?;
        *pending += 1;
        queue.accepted.insert(job_id);
        Ok(())
    }
}
pub fn run_job(
    db: &Database,
    access: &FileAccess,
    journal: &mut journal::Journal,
    args: LibraryImportArgs,
    emit: &impl Fn(ImportEvent),
) {
    run_job_until(db, access, journal, args, emit, &AtomicBool::new(false));
}
pub fn run_job_until(
    db: &Database,
    access: &FileAccess,
    journal: &mut journal::Journal,
    args: LibraryImportArgs,
    emit: &impl Fn(ImportEvent),
    closing: &AtomicBool,
) {
    run_accepted_job(db, access, journal, args, access.revision(), emit, closing);
}
/// Waits for `time`, or until Folio closes: then it is true at once.
fn closes_within(
    time: Duration,
    (count, changed): &(Mutex<usize>, std::sync::Condvar),
    closing: &AtomicBool,
) -> bool {
    let count = count.lock().unwrap_or_else(|e| e.into_inner());
    let open = |_: &mut usize| !closing.load(Ordering::Acquire);
    drop(changed.wait_timeout_while(count, time, open));
    closing.load(Ordering::Acquire)
}
fn run_accepted_job(
    db: &Database,
    access: &FileAccess,
    journal: &mut journal::Journal,
    args: LibraryImportArgs,
    revision: u64,
    emit: &impl Fn(ImportEvent),
    closing: &AtomicBool,
) {
    let root_check = db.profile.validate_library(&db.library_dir());
    let candidates = walk::enumerate(&args.paths);
    let total = candidates.len() as u32;
    let mut done = ImportDonePayload {
        job_id: args.job_id.clone(),
        total,
        added: 0,
        duplicates: 0,
        unsupported: Vec::new(),
        failed: Vec::new(),
    };
    for (index, candidate) in candidates.into_iter().enumerate() {
        if closing.load(Ordering::Acquire) {
            break;
        }
        let path = candidate.path.to_string_lossy().into_owned();
        let file_name = candidate
            .path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let result = candidate.error.map_or_else(
            || {
                root_check.clone()?;
                // A failed item must never unwind the worker and lose completion.
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    pipeline::item_with_control(
                        db,
                        journal,
                        &candidate.path,
                        &pipeline::ImportControl {
                            access,
                            revision,
                            closing,
                        },
                    )
                }))
                .unwrap_or_else(|_| {
                    Err(AppError::new(ErrorCode::Internal, "Import worker panicked"))
                })
            },
            Err,
        );
        let (outcome, book, error) = match result {
            Ok((outcome, book)) => {
                match outcome {
                    ImportOutcome::Added => done.added += 1,
                    ImportOutcome::Duplicate => done.duplicates += 1,
                    _ => done.unsupported.push(file_name.clone()),
                }
                (outcome, book, None)
            }
            Err(e) => {
                log::error!("library_import {}: {e}", candidate.path.display());
                done.failed.push(ImportFailure {
                    path: path.clone(),
                    file_name: file_name.clone(),
                    error: e.clone(),
                });
                (ImportOutcome::Failed, None, Some(e))
            }
        };
        emit(ImportEvent::Item(Box::new(ImportItemPayload {
            job_id: args.job_id.clone(),
            index: index as u32,
            total,
            path,
            file_name,
            outcome,
            book,
            error,
        })));
    }
    emit(ImportEvent::Done(done));
}

#[cfg(test)]
mod batch2_tests {
    use super::*;
    #[test]
    fn closing_stops_between_items() {
        let temp = tempfile::tempdir().unwrap();
        let profile = crate::profile::Profile::resolve(
            Some(temp.path().join("profile").into_os_string()),
            || panic!(),
        )
        .unwrap();
        let db = Database::open(profile.clone(), profile.root.join("library"));
        let mut paths = Vec::new();
        for n in 0..3 {
            let path = temp.path().join(format!("{n}.txt"));
            std::fs::write(&path, format!("book {n}")).unwrap();
            paths.push(path.to_string_lossy().into_owned());
        }
        let closing = AtomicBool::new(false);
        let seen = std::cell::Cell::new(0);
        run_job_until(
            &db,
            &FileAccess::default(),
            &mut journal::Journal::load(&db).unwrap(),
            LibraryImportArgs {
                job_id: "close".into(),
                paths,
            },
            &|event| {
                if matches!(event, ImportEvent::Item(_)) {
                    seen.set(seen.get() + 1);
                    closing.store(true, Ordering::Release);
                }
            },
            &closing,
        );
        assert_eq!(seen.get(), 1);
        assert_eq!(db.list().unwrap().len(), 1);
    }
}

#[cfg(test)]
mod upkeep_tests {
    use super::*;

    /// Runs the library until its startup upkeep is over; true per change it reported.
    fn changes(db: Database) -> usize {
        let (sender, receiver) = mpsc::channel();
        drop(Library::start(db, move |event| {
            sender
                .send(matches!(event, ImportEvent::LibraryChanged))
                .unwrap()
        }));
        // Ends when the last thread has let go of the sender.
        receiver.iter().filter(|changed| *changed).count()
    }

    #[test]
    fn a_library_left_running_is_copied_every_day_until_it_closes() {
        let temp = tempfile::tempdir().unwrap();
        let profile = crate::profile::Profile::resolve(
            Some(temp.path().join("profile").into_os_string()),
            || panic!(),
        )
        .unwrap();
        let start = |every, today: &Arc<Mutex<chrono::NaiveDate>>| {
            let db = Database::open(profile.clone(), profile.root.join("library"));
            let today = today.clone();
            Library::start_with(db, |_| {}, every, move || *today.lock().unwrap())
        };
        let soon = |what: &str, done: &dyn Fn() -> bool| {
            let since = std::time::Instant::now();
            while !done() {
                assert!(since.elapsed() < Duration::from_secs(10), "{what}");
                std::thread::sleep(Duration::from_millis(5));
            }
            since.elapsed()
        };
        let copied = |day: &str| {
            let copy = profile.root.join(format!("library.db.bak-{day}"));
            soon(day, &|| copy.exists());
        };
        Database::open(profile.clone(), profile.root.join("library"))
            .insert(&crate::db::NewBook {
                id: "0123456789abcdef0123456789abcdef".into(),
                format: "txt".into(),
                title: "Kept".into(),
                author: None,
                language: None,
                file_name: "kept.txt".into(),
                file_size: 4,
                cover: false,
                metadata: serde_json::json!({}),
            })
            .unwrap();
        let today = Arc::new(Mutex::new("2026-12-23".parse().unwrap()));
        // Looks often: the days go by while it runs.
        let library = start(Duration::from_millis(10), &today);
        copied("2026-12-23");
        for day in ["2026-12-24", "2026-12-25"] {
            *today.lock().unwrap() = day.parse().unwrap();
            copied(day);
        }
        library.close();
        soon("stopped", &|| Arc::strong_count(&today) == 1);
        // Looks once an hour: closing does not wait for that, and there is no copy after it.
        *today.lock().unwrap() = "2026-12-26".parse().unwrap();
        let library = start(COPY_EVERY, &today);
        copied("2026-12-26");
        *today.lock().unwrap() = "2026-12-27".parse().unwrap();
        library.close();
        let waited = soon("stopped at once", &|| Arc::strong_count(&today) == 1);
        assert!(waited < Duration::from_secs(2), "{waited:?}");
        assert!(!profile.root.join("library.db.bak-2026-12-27").exists());
    }

    #[test]
    fn upkeep_reports_a_change_once_and_only_when_it_made_one() {
        let temp = tempfile::tempdir().unwrap();
        let profile = crate::profile::Profile::resolve(
            Some(temp.path().join("profile").into_os_string()),
            || panic!(),
        )
        .unwrap();
        let root = temp.path().join("new");
        std::fs::create_dir(&root).unwrap();
        let root = crate::profile::canonical(&root).unwrap();
        let old = root.with_file_name("old");
        std::fs::create_dir(&old).unwrap();
        let open = || Database::open(profile.clone(), root.clone());
        let mut ids = Vec::new();
        for text in ["one", "two"] {
            let id = blake3::hash(text.as_bytes()).to_hex()[..32].to_owned();
            open()
                .insert(&crate::db::NewBook {
                    id: id.clone(),
                    format: "txt".into(),
                    title: text.into(),
                    author: None,
                    language: None,
                    file_name: format!("{text}.txt"),
                    file_size: 3,
                    cover: false,
                    metadata: serde_json::json!({}),
                })
                .unwrap();
            std::fs::write(old.join(format!("{id}.txt")), text).unwrap();
            ids.push(id);
        }
        assert_eq!(changes(open()), 0);
        // The library was copied on the way.
        let copies = crate::storage::copies(&profile.database, |rest| {
            rest.strip_prefix("bak-")?.parse::<chrono::NaiveDate>().ok()
        });
        assert!(!copies.is_empty());
        std::fs::write(
            profile.root.join("folder-move.json"),
            serde_json::json!({"from":[old],"to":root}).to_string(),
        )
        .unwrap();
        // Two books arrive, one report.
        assert_eq!(changes(open()), 1);
        assert!(
            ids.iter()
                .all(|id| root.join(format!("{id}.txt")).is_file())
        );
        assert_eq!(changes(open()), 0);
    }
}

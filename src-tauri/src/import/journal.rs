use crate::{
    contract::*,
    db::{Database, db_error},
    storage::{atomic_write, quarantine},
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize, Deserialize)]
struct Entry {
    path: PathBuf,
    book_id: Option<String>,
    durable: bool,
    /// Library folder the file belongs to; absent for covers and in older journals.
    /// It keeps the entry meaningful after the user switches to another folder.
    #[serde(default)]
    root: Option<PathBuf>,
}
pub struct Journal {
    path: PathBuf,
    entries: Vec<Entry>,
}
impl Journal {
    pub fn load(db: &Database) -> Result<Self, AppError> {
        let path = db.profile.root.join("import-journal.json");
        db.managed_path(&path)?;
        let entries = match fs::read(&path) {
            // Without it a few leftover files stay. Refusing instead would last for ever,
            // because every start reads the same file.
            Ok(bytes) => match Self::parse(db, &bytes) {
                Ok(entries) => entries,
                Err(e) => {
                    log::error!("import journal: {e}");
                    quarantine(&path)?;
                    Vec::new()
                }
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(super::walk::io(&path, "read", e)),
        };
        let mut journal = Self { path, entries };
        if !db.library_offline() {
            journal.reconcile(db)?;
        }
        Ok(journal)
    }
    /// Every entry names a file that Folio may delete, so one that does not rules out them all.
    fn parse(db: &Database, bytes: &[u8]) -> Result<Vec<Entry>, AppError> {
        let mut entries: Vec<Entry> = serde_json::from_slice(bytes).map_err(db_error)?;
        for entry in &mut entries {
            // Older journals name no folder. Pin it now, before the user can switch.
            entry.root = Self::validate(db, entry)?;
        }
        Ok(entries)
    }
    fn save(&self) -> Result<(), AppError> {
        atomic_write(
            &self.path,
            &serde_json::to_value(&self.entries).map_err(db_error)?,
        )
        .map_err(|e| super::walk::io(&self.path, "write", e))
    }
    pub fn claim(
        &mut self,
        db: &Database,
        path: &Path,
        id: Option<&str>,
        durable: bool,
    ) -> Result<(), AppError> {
        db.managed_path(path)?;
        if path
            .try_exists()
            .map_err(|e| super::walk::io(path, "write", e))?
        {
            return Err(super::walk::io(
                path,
                "write",
                "Refusing to overwrite an unowned file",
            ));
        }
        self.entries.push(Entry {
            path: path.to_owned(),
            book_id: id.map(str::to_owned),
            durable,
            root: (path.parent() == Some(db.library_dir().as_path())).then(|| db.library_dir()),
        });
        self.save()
    }
    /// Checks the shape of an entry without touching the disk. Returns the library folder it
    /// lies in, or None for a cover.
    fn validate(db: &Database, entry: &Entry) -> Result<Option<PathBuf>, AppError> {
        let name = entry
            .path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| db_error("Bad journal name"))?;
        let parent = entry.path.parent();
        let root = entry.root.clone().unwrap_or_else(|| db.library_dir());
        let in_library = parent == Some(root.as_path());
        let in_covers = parent == Some(db.profile.covers.as_path());
        let valid = if let Some(id) = &entry.book_id {
            crate::db::validate_id(id).map_err(db_error)?;
            in_library
                && [
                    format!("{id}.epub"),
                    format!("{id}.txt"),
                    format!(".{id}.epub.part"),
                    format!(".{id}.txt.part"),
                ]
                .contains(&name.to_owned())
                || in_covers && name == format!("{id}.jpg")
        } else {
            (in_library || in_covers) && name.starts_with(".import-") && name.ends_with(".tmp")
        };
        if !valid {
            return Err(db_error("Journal path is outside generated layout"));
        }
        Ok((!in_covers).then_some(root))
    }
    /// Cleans up after an import. Entries of an earlier library folder wait for
    /// `reconcile_all`, because probing a disconnected drive can be slow.
    pub fn reconcile(&mut self, db: &Database) -> Result<(), AppError> {
        self.sweep(db, false)
    }
    pub fn reconcile_all(&mut self, db: &Database) -> Result<(), AppError> {
        self.sweep(db, true)
    }
    fn sweep(&mut self, db: &Database, everywhere: bool) -> Result<(), AppError> {
        let current = db.library_dir();
        // Look at every path before deleting anything.
        let mut due = Vec::new();
        for entry in &self.entries {
            let root = entry.root.as_deref();
            let elsewhere = root.is_some_and(|root| root != current);
            // A folder that cannot be reached keeps its entries until it comes back.
            let reachable = (everywhere || !elsewhere) && root.is_none_or(Path::is_dir);
            if reachable {
                db.managed_path(&entry.path)?;
            }
            due.push(reachable.then_some(elsewhere));
        }
        let mut remaining = Vec::new();
        for (entry, due) in self.entries.iter().zip(due) {
            let Some(elsewhere) = due else {
                remaining.push(entry.clone());
                continue;
            };
            let keep = match &entry.book_id {
                Some(id) if entry.durable => match db.get(id) {
                    // The library knows this book. In another folder this may be its only copy.
                    Ok(book) => {
                        elsewhere
                            || entry.path == Path::new(&book.file_path)
                            || book
                                .cover_path
                                .as_ref()
                                .is_some_and(|p| entry.path == Path::new(p))
                    }
                    Err(e) if e.code == ErrorCode::BookNotFound => false,
                    Err(e) => return Err(e),
                },
                _ => false,
            };
            if !keep
                && let Err(e) = fs::remove_file(&entry.path)
                && e.kind() != std::io::ErrorKind::NotFound
            {
                log::error!("import cleanup {}: {e}", entry.path.display());
                remaining.push(entry.clone());
            }
        }
        self.entries = remaining;
        self.save()
    }
}

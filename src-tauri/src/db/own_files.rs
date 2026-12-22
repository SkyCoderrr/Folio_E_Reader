use super::*;
use crate::library_folder::same_path;
use rusqlite::{OptionalExtension, params};
use std::path::Path;

/// The files of a book that Folio made itself, in every library folder it has used. Only these
/// are Folio's to delete. A file that was there before, or that the user added from inside such a
/// folder, may be the only copy there is. None for books from before this was recorded: nothing is
/// known about their files. Kept in books.meta_json.ownFiles.
#[derive(Clone, Default)]
pub(crate) struct OwnFiles(Option<Vec<String>>);
impl OwnFiles {
    /// For a book whose files so far, if any, all belong to the user.
    pub fn none() -> Self {
        Self(Some(Vec::new()))
    }
    pub fn recorded(&self) -> bool {
        self.0.is_some()
    }
    pub fn has(&self, path: &Path) -> bool {
        let mut files = self.0.iter().flatten();
        files.any(|own| same_path(Path::new(own), path))
    }
    /// Says nothing new about a book whose files are unknown: a moved file is still unknown.
    pub fn add(&mut self, path: &Path) {
        if !self.has(path)
            && let Some(files) = &mut self.0
        {
            files.push(path.to_string_lossy().into_owned());
        }
    }
    /// The file is gone. Another one that appears under its name later is not Folio's.
    pub fn drop(&mut self, path: &Path) {
        if let Some(files) = &mut self.0 {
            files.retain(|own| !same_path(Path::new(own), path));
        }
    }
    pub fn to_json(&self) -> serde_json::Value {
        serde_json::json!(self.0)
    }
}
pub(super) fn read(c: &Connection, id: &str) -> Result<OwnFiles, AppError> {
    let json: Option<Option<String>> = c
        .query_row(
            "SELECT json_extract(meta_json,'$.ownFiles') FROM books WHERE id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()
        .map_err(db_error)?;
    Ok(OwnFiles(
        json.flatten()
            .and_then(|json| serde_json::from_str(&json).ok()),
    ))
}
impl Database {
    pub(crate) fn own_files(&self, id: &str) -> Result<OwnFiles, AppError> {
        self.with(|c| read(c, id))
    }
    pub(crate) fn set_own_files(&self, id: &str, files: &OwnFiles) -> Result<(), AppError> {
        if !files.recorded() {
            return Ok(());
        }
        self.with(|c| {
            c.execute(
                "UPDATE books SET meta_json=json_set(meta_json,'$.ownFiles',json(?2)) WHERE id=?1",
                params![id, files.to_json().to_string()],
            )
            .map_err(db_error)?;
            Ok(())
        })
    }
}

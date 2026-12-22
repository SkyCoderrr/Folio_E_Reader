use super::*;
use crate::library_folder::same_path;
use rusqlite::{OptionalExtension, params};
use std::{collections::HashSet, ffi::OsString, path::Path};

/// The files of a book that Folio made itself, in every library folder it has used. Only these
/// are Folio's to delete. A file that was there before, or that the user added from inside such a
/// folder, may be the only copy there is. None where nothing is known: the book was added by a
/// build that did not record this yet, or its file was not there when version 1 was upgraded.
/// Kept in books.meta_json.ownFiles.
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
/// Version 1 kept no such record, but it refused to import a book or to move the library when a file
/// already had the name, so each book file in its library folder is its own. (Or the user's copy of
/// that, after a folder change without a move. Nothing tells these apart, and version 1 deleted
/// them as well.) Only for its databases: later builds also took over files they found.
pub(super) fn record_version_1(c: &Connection, library: &Path) -> Result<(), AppError> {
    let mut books = c
        .prepare("SELECT id,file_rel_path FROM books")
        .map_err(db_error)?;
    let books = books
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .and_then(Iterator::collect::<Result<Vec<(String, String)>, _>>)
        .map_err(db_error)?;
    if books.is_empty() {
        return Ok(());
    }
    // One look at the folder, because a network drive is slow to answer for each file. While it is
    // away, its files are taken to be there. A file that is known to be gone is not recorded:
    // what the user puts in its place later is not Folio's.
    let there: Option<HashSet<OsString>> = std::fs::read_dir(library)
        .and_then(|entries| {
            entries
                .map(|entry| Ok(entry?.file_name().to_ascii_lowercase()))
                .collect()
        })
        .inspect_err(|e| log::warn!("{} cannot be listed: {e}", library.display()))
        .ok();
    for (id, name) in books {
        if there
            .as_ref()
            .is_none_or(|there| there.contains(&OsString::from(&name)))
        {
            let mut own = OwnFiles::none();
            own.add(&library.join(name));
            write(c, &id, &own)?;
        }
    }
    Ok(())
}
fn write(c: &Connection, id: &str, files: &OwnFiles) -> Result<(), AppError> {
    c.execute(
        "UPDATE books SET meta_json=json_set(meta_json,'$.ownFiles',json(?2)) WHERE id=?1",
        params![id, files.to_json().to_string()],
    )
    .map_err(db_error)?;
    Ok(())
}
impl Database {
    pub(crate) fn own_files(&self, id: &str) -> Result<OwnFiles, AppError> {
        self.with(|c| read(c, id))
    }
    pub(crate) fn set_own_files(&self, id: &str, files: &OwnFiles) -> Result<(), AppError> {
        if !files.recorded() {
            return Ok(());
        }
        self.with(|c| write(c, id, files))
    }
}

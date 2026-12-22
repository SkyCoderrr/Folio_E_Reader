use super::{
    anchor::Prepared,
    old_pages::Rules,
    paragraphs::{sample, shape},
    *,
};
use crate::profile::{canonical_future, within};
use std::{collections::HashSet, fs, path::Path, time::Duration};
/// Part of the cache key. Raise it whenever decoding, splitting or the pages themselves change, and
/// keep the old way for `old_pages`, as `first` does for version 1.
pub(super) const GENERATOR_VERSION: u32 = 2;
const MANIFEST: &str = "manifest.json";
const CHECKED: &str = "checked";
/// Windows writes files out within seconds. This leaves plenty of room.
const SETTLED: Duration = Duration::from_secs(600);
fn safe(db: &Database, path: &Path) -> Result<(), AppError> {
    let resolved = canonical_future(path)?;
    if !within(&resolved, &db.profile.cache) || resolved != path {
        return Err(io_error("TXT cache path redirected"));
    }
    Ok(())
}
fn page_name(index: usize) -> String {
    format!("s{:04}.html", index + 1)
}
/// Whether every page of a manifest is a plain file directly in `dir`, with its content. The
/// directory was checked before, so one listing answers for the names of thousands of chapters.
/// The pages are not flushed when they are written, so the manifest can outlive their content
/// after a power loss. Opening each one takes a while in a long book, so once they were seen whole
/// long after they were written, `CHECKED` says that they are safely on the disk.
fn complete(dir: &Path, manifest: &TxtManifest) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    let files: HashSet<_> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .map(|e| e.file_name())
        .collect();
    let checked = files.contains(std::ffi::OsStr::new(CHECKED));
    let whole = manifest.sections.iter().enumerate().all(|(i, s)| {
        let name = page_name(i);
        let path = dir.join(&name);
        s.path == path.to_string_lossy()
            && files.contains(std::ffi::OsStr::new(&name))
            && (checked || fs::File::open(path).is_ok_and(html::is_whole))
    });
    let settled = || {
        let written = fs::metadata(dir.join(MANIFEST)).and_then(|m| m.modified());
        written.is_ok_and(|at| at.elapsed().is_ok_and(|age| age > SETTLED))
    };
    if whole && !checked && settled() {
        // Without it the pages are only checked again. An existing name is never written to.
        let _ = fs::File::create_new(dir.join(CHECKED));
    }
    whole
}
pub use super::language::language;
impl Database {
    pub fn txt_prepare(&self, id: &str, settings: &TxtSettings) -> Result<TxtManifest, AppError> {
        let prefs = self.txt_prefs(id)?;
        let pattern = prefs
            .chapter_regex
            .as_deref()
            .unwrap_or(&settings.chapter_regex);
        let max = prefs
            .heading_max_chars
            .unwrap_or(settings.heading_max_chars);
        let mode = prefs.paragraph_mode.unwrap_or(settings.paragraph_mode);
        let rules = Rules {
            generator: GENERATOR_VERSION,
            pattern: pattern.to_owned(),
            heading_max: max,
            chunk: settings.fallback_chunk_chars,
            mode,
        };
        // Fixed lexical key order is the canonical parameter JSON, independent of map insertion order.
        let params = serde_json::json!({"chapterRegex":pattern,"encoding":prefs.encoding,"fallbackChunkChars":settings.fallback_chunk_chars,"generatorVersion":GENERATOR_VERSION,"headingMaxChars":max,"paragraphMode":mode});
        let canonical = format!(
            "{{\"chapterRegex\":{},\"encoding\":{},\"fallbackChunkChars\":{},\"generatorVersion\":{},\"headingMaxChars\":{},\"paragraphMode\":{}}}",
            params["chapterRegex"],
            params["encoding"],
            params["fallbackChunkChars"],
            params["generatorVersion"],
            params["headingMaxChars"],
            params["paragraphMode"]
        );
        let hash = blake3::hash(canonical.as_bytes()).to_hex()[..16].to_owned();
        let dir = self.profile.cache.join("txt").join(id).join(&hash);
        safe(self, &dir)?;
        let manifest_path = dir.join(MANIFEST);
        safe(self, &manifest_path)?;
        if let Ok(bytes) = fs::read(&manifest_path)
            && let Ok(manifest) = serde_json::from_slice::<TxtManifest>(&bytes)
            && manifest.book_id == id
            && complete(&dir, &manifest)
        {
            self.txt_book(id).and_then(|b| {
                if b.file_missing {
                    Err(
                        AppError::new(ErrorCode::BookFileMissing, "Book file missing")
                            .with_details(serde_json::json!({"bookId":id,"path":b.file_path})),
                    )
                } else {
                    Ok(b)
                }
            })?;
            let basis = self.txt_basis(id)?;
            if basis.params.as_deref() != Some(&hash) {
                let (text, _) = self.txt_decode(id, &prefs)?;
                let sections = split::split(&text, pattern, max, settings.fallback_chunk_chars)?;
                let text = Prepared {
                    text: &text,
                    sections: &sections,
                    shape: shape(&sample(&text)),
                    rules,
                    total: manifest.total_chars,
                };
                self.txt_move_places(&manifest, &hash, basis, &text)?;
            }
            self.txt_metadata(&manifest)?;
            return Ok(manifest);
        }
        let (text, enc) = self.txt_decode(id, &prefs)?;
        let sections = split::split(&text, pattern, max, settings.fallback_chunk_chars)?;
        let sampled = sample(&text);
        let book_shape = shape(&sampled);
        fs::create_dir_all(&dir).map_err(io_error)?;
        safe(self, &dir)?;
        // A link left under a page name would redirect the write. The old manifest and
        // `CHECKED` say nothing about the new pages.
        for entry in fs::read_dir(&dir).map_err(io_error)?.flatten() {
            let old = [MANIFEST, CHECKED]
                .iter()
                .any(|name| entry.file_name() == *name);
            if old || entry.file_type().is_ok_and(|t| t.is_symlink()) {
                fs::remove_file(entry.path()).map_err(io_error)?;
            }
        }
        let mut manifest = TxtManifest {
            book_id: id.into(),
            encoding: enc.used,
            detected_encoding: enc.detected,
            lang: language::language(&sampled).into(),
            total_chars: text.encode_utf16().count() as u64,
            sections: Vec::with_capacity(sections.len()),
        };
        for (i, s) in sections.iter().enumerate() {
            let path = dir.join(page_name(i));
            let html = html::section(s, &text, &manifest.lang, mode, book_shape);
            fs::write(&path, html).map_err(io_error)?;
            manifest.sections.push(TxtSection {
                index: i as u32,
                title: s.title.clone(),
                path: path.to_string_lossy().into_owned(),
                start_char: s.start_char,
                chars: s.chars,
                continued: s.continued,
            });
        }
        crate::storage::atomic_write(
            &manifest_path,
            &serde_json::to_value(&manifest).map_err(io_error)?,
        )?;
        let basis = self.txt_basis(id)?;
        let text = Prepared {
            text: &text,
            sections: &sections,
            shape: book_shape,
            rules,
            total: manifest.total_chars,
        };
        self.txt_move_places(&manifest, &hash, basis, &text)?;
        self.txt_metadata(&manifest)?;
        Ok(manifest)
    }
    fn txt_metadata(&self, manifest: &TxtManifest) -> Result<(), AppError> {
        self.with(|c| {
            let tx = c.transaction().map_err(db_error)?;
            tx.execute(
                "UPDATE books SET total_chars=?2,language=?3 WHERE id=?1",
                params![manifest.book_id, i64::try_from(manifest.total_chars).map_err(db_error)?, manifest.lang],
            )
            .map_err(db_error)?;
            tx.execute(
                "INSERT INTO book_prefs(book_id,txt_detected_enc) VALUES (?1,?2) ON CONFLICT(book_id) DO UPDATE SET txt_detected_enc=excluded.txt_detected_enc",
                params![
                    manifest.book_id,
                    super::enum_string(manifest.detected_encoding)?
                ],
            )
            .map_err(db_error)?;
            tx.commit().map_err(db_error)
        })
    }
}

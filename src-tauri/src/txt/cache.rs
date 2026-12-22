use super::{
    anchor::Prepared,
    paragraphs::{Shape, sample, shape},
    split::Section,
    *,
};
use crate::profile::{canonical_future, within};
use std::{collections::HashSet, fs, path::Path};
/// Part of the cache key. Raise it whenever decoding, splitting or the pages themselves change.
const GENERATOR_VERSION: u32 = 2;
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
/// Whether every page of a manifest is a plain file directly in `dir`. The directory was checked
/// before, so one listing answers for thousands of chapters.
fn complete(dir: &Path, manifest: &TxtManifest) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    let files: HashSet<_> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .map(|e| e.file_name())
        .collect();
    manifest.sections.iter().enumerate().all(|(i, s)| {
        let name = page_name(i);
        s.path == dir.join(&name).to_string_lossy() && files.contains(std::ffi::OsStr::new(&name))
    })
}
/// Which preparation the saved places of a book belong to.
struct Basis {
    params: Option<String>,
    encoding: Option<String>,
    total: Option<u64>,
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
        let manifest_path = dir.join("manifest.json");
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
                    mode,
                    total: manifest.total_chars,
                };
                self.txt_reanchor(&manifest, &hash, basis, &text)?;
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
        // A link left under a page name would redirect the write.
        for entry in fs::read_dir(&dir).map_err(io_error)?.flatten() {
            if entry.file_type().is_ok_and(|t| t.is_symlink()) {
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
            let html = page(s, &text, &manifest.lang, mode, book_shape);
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
        self.txt_forget(&dir, basis.params.as_deref());
        let text = Prepared {
            text: &text,
            sections: &sections,
            shape: book_shape,
            mode,
            total: manifest.total_chars,
        };
        self.txt_reanchor(&manifest, &hash, basis, &text)?;
        self.txt_metadata(&manifest)?;
        Ok(manifest)
    }
    /// Removes what older rules and versions prepared for the book, except `last`: the reader may
    /// still show those pages.
    fn txt_forget(&self, dir: &Path, last: Option<&str>) {
        let Some(entries) = dir.parent().and_then(|p| fs::read_dir(p).ok()) else {
            return;
        };
        for entry in entries.flatten() {
            let old = entry.path();
            if old != dir
                && last.is_none_or(|last| entry.file_name() != last)
                && entry.file_type().is_ok_and(|t| t.is_dir())
                && let Err(e) = fs::remove_dir_all(&old)
            {
                log::warn!("old TXT pages {}: {e}", old.display());
            }
        }
    }
    fn txt_basis(&self, id: &str) -> Result<Basis, AppError> {
        self.with(|c| {
            c.query_row(
                "SELECT json_extract(meta_json,'$.txtBasis.params'),coalesce(json_extract(meta_json,'$.txtBasis.encoding'),(SELECT txt_detected_enc FROM book_prefs WHERE book_id=id)),total_chars FROM books WHERE id=?1",
                [id],
                |r| {
                    Ok(Basis {
                        params: r.get(0)?,
                        encoding: r.get(1)?,
                        total: r.get::<_, Option<i64>>(2)?.and_then(|n| n.try_into().ok()),
                    })
                },
            )
            .map_err(db_error)
        })
    }
    /// Moves the reading position and the bookmarks of a book to newly prepared pages.
    fn txt_reanchor(
        &self,
        manifest: &TxtManifest,
        params: &str,
        basis: Basis,
        text: &Prepared,
    ) -> Result<(), AppError> {
        if basis.params.as_deref() == Some(params) {
            return Ok(());
        }
        let id = &manifest.book_id;
        let encoding = super::enum_string(manifest.encoding)?;
        let old_total = basis
            .total
            .filter(|_| basis.encoding.is_some_and(|old| old != encoding));
        // Places that cannot be read or moved stay as they are.
        let relocate = |json: &str| {
            let old = serde_json::from_str::<Locator>(json).ok()?;
            let new = text.relocate(&old, old_total)?;
            Some((serde_json::to_string(&new).ok()?, new))
        };
        self.with(|c| {
            let tx = c.transaction().map_err(db_error)?;
            let rows = |sql: &str| {
                tx.prepare(sql)
                    .and_then(|mut s| {
                        s.query_map([id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
                            .collect::<Result<Vec<_>, _>>()
                    })
                    .map_err(db_error)
            };
            for (_, json) in rows("SELECT 0,locator_json FROM positions WHERE book_id=?1")? {
                if let Some((json, new)) = relocate(&json) {
                    tx.execute(
                        "UPDATE positions SET locator_json=?2 WHERE book_id=?1",
                        params![id, json],
                    )
                    .map_err(db_error)?;
                    tx.execute(
                        "UPDATE books SET progress=?2 WHERE id=?1",
                        params![id, new.progress],
                    )
                    .map_err(db_error)?;
                }
            }
            for (bookmark, json) in rows("SELECT id,locator_json FROM bookmarks WHERE book_id=?1")? {
                if let Some((json, new)) = relocate(&json) {
                    // The label names the new chapter. Text read in the wrong encoding goes too.
                    tx.execute(
                        "UPDATE bookmarks SET locator_json=?2,progress=?3,chapter_title=CASE WHEN chapter_title IS NULL THEN NULL ELSE ?4 END,snippet=CASE WHEN ?5 AND snippet IS NOT NULL THEN ?6 ELSE snippet END WHERE id=?1",
                        params![
                            bookmark,
                            json,
                            new.progress,
                            text.sections[new.section_index as usize].title,
                            old_total.is_some(),
                            new.snippet
                        ],
                    )
                    .map_err(db_error)?;
                }
            }
            tx.execute(
                "UPDATE books SET meta_json=json_set(meta_json,'$.txtBasis',json_object('params',?2,'encoding',?3)) WHERE id=?1",
                params![id, params, encoding],
            )
            .map_err(db_error)?;
            tx.commit().map_err(db_error)
        })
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
fn page(section: &Section, text: &str, lang: &str, mode: TxtParagraphMode, book: Shape) -> String {
    let title = if section.continued {
        ""
    } else {
        &section.title
    };
    let body = &text[section.heading_end..section.end];
    html::render_in(title, body, lang, mode, book)
}

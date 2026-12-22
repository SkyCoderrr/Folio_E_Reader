//! Text the user saves outside Folio (notes as Markdown): a usable file name, and a write that
//! leaves an existing file whole until the new one is complete.
use crate::{
    contract::{AppError, ErrorCode},
    storage,
};
use std::{fs, io::Write, path::Path};

/// Leaves room for the folder in the 260 characters many Windows programs still end at.
const STEM_MAX: usize = 120;

/// A file name Windows accepts, made from any text, usually the title of a book.
pub fn file_name(suggested: &str) -> String {
    let lower = suggested.trim_end().to_ascii_lowercase();
    let (stem, extension) = match [".md", ".txt"].iter().find(|e| lower.ends_with(**e)) {
        Some(extension) => {
            let name = suggested.trim_end();
            (&name[..name.len() - extension.len()], *extension)
        }
        None => (suggested, ".md"),
    };
    let spaced: String = stem
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                ' '
            } else {
                c
            }
        })
        .collect();
    let words = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut stem = String::new();
    let mut units = 0;
    for c in words.chars() {
        units += c.len_utf16();
        if units > STEM_MAX {
            break;
        }
        stem.push(c);
    }
    // Windows drops dots and spaces at the end of a name.
    let stem = stem.trim_matches([' ', '.']);
    if stem.is_empty() {
        return format!("Notes{extension}");
    }
    // CON, NUL, COM1 and the like are devices, whatever follows the first dot.
    let device = stem
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let numbered = |name: &str| {
        device
            .strip_prefix(name)
            .is_some_and(|n| n.chars().count() == 1 && n.contains(|c| "0123456789¹²³".contains(c)))
    };
    let reserved = ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].contains(&device.as_str())
        || numbered("COM")
        || numbered("LPT");
    let mark = if reserved { "_" } else { "" };
    format!("{mark}{stem}{extension}")
}

fn failed(path: &Path, op: &str, error: std::io::Error) -> AppError {
    AppError::new(ErrorCode::IoError, error.to_string()).with_details(
        serde_json::json!({"path":path.to_string_lossy(),"op":op,"osCode":error.raw_os_error()}),
    )
}
pub fn write(path: &Path, text: &str) -> Result<(), AppError> {
    // Replacing a link would leave the file it stands for as it was.
    let target = match fs::symlink_metadata(path) {
        Ok(found) if found.is_symlink() => {
            fs::canonicalize(path).map_err(|e| failed(path, "write", e))?
        }
        _ => path.to_owned(),
    };
    // Beside the target, so that taking its name is one step on one drive.
    let temporary = target.with_file_name(format!(
        ".folio-{}-{}.tmp",
        std::process::id(),
        crate::db::now()
    ));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|e| failed(path, "write", e))?;
    let written = file
        .write_all(text.as_bytes())
        .and_then(|()| file.sync_all());
    drop(file);
    let result = written
        .map_err(|e| failed(path, "write", e))
        .and_then(|()| {
            storage::replace(&temporary, &target).map_err(|e| failed(path, "rename", e))
        });
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_what_windows_accepts_and_a_reader_recognises() {
        for (title, name) in [
            ("Emma – notes.md", "Emma – notes.md"),
            ("西游记：第一回？.md", "西游记：第一回？.md"),
            ("Moby Dick: or, the Whale", "Moby Dick or, the Whale.md"),
            ("What if? .TXT", "What if.txt"),
            (r"..\..\Start Menu\x.exe", "Start Menu x.exe.md"),
            ("Vol. 2...", "Vol. 2.md"),
            ("a\tb\nc\0d", "a b c d.md"),
            ("con", "_con.md"),
            ("Aux.notes.md", "_Aux.notes.md"),
            ("COM1.md", "_COM1.md"),
            ("Common sense.md", "Common sense.md"),
            ("COM10.md", "COM10.md"),
            (" ?.md", "Notes.md"),
            ("", "Notes.md"),
        ] {
            assert_eq!(file_name(title), name, "{title:?}");
        }
    }
    #[test]
    fn a_long_name_ends_between_characters() {
        let name = file_name(&format!("a{}.md", "😀".repeat(200)));
        assert_eq!(name, format!("a{}.md", "😀".repeat(59)));
    }
    #[test]
    fn writes_the_text_byte_for_byte_and_replaces_a_file_whole() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Notes 笔记.md");
        fs::write(&path, "an older and longer export").unwrap();
        write(&path, "> 引文 😀\r\n\nnote\n").unwrap();
        assert_eq!(fs::read(&path).unwrap(), "> 引文 😀\r\n\nnote\n".as_bytes());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
    #[test]
    fn a_failed_write_says_where_and_leaves_nothing_behind() {
        let dir = tempfile::tempdir().unwrap();
        let taken = dir.path().join("taken.md");
        fs::create_dir(&taken).unwrap();
        let error = write(&taken, "text").unwrap_err();
        assert_eq!(error.code, ErrorCode::IoError);
        let details = error.details.unwrap();
        assert_eq!(details["path"], taken.to_string_lossy().as_ref());
        assert_eq!(details["op"], "rename");
        assert!(details["osCode"].is_i64());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        let missing = dir.path().join("no folder").join("x.md");
        assert_eq!(
            write(&missing, "text").unwrap_err().details.unwrap()["op"],
            "write"
        );
    }
}

//! Books Folio was asked to open from Explorer or a command line, kept until the UI takes them.
use std::{
    ffi::OsString,
    path::{Component, Path, Prefix},
    sync::{Mutex, PoisonError},
};

const MAX_PENDING: usize = 10_000; // library_import's limit

#[derive(Default)]
pub struct OpenFiles(Mutex<Vec<String>>);
impl OpenFiles {
    pub fn push(&self, paths: Vec<String>) {
        let mut pending = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        for path in paths {
            if pending.len() < MAX_PENDING && !pending.contains(&path) {
                pending.push(path);
            }
        }
    }
    pub fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

/// An absolute drive or UNC path of a book file. Existence is the import's business.
pub fn accepts(path: &str) -> bool {
    let file = Path::new(path);
    file.is_absolute()
        && !path.chars().any(char::is_control)
        && matches!(
            file.components().next(),
            Some(Component::Prefix(prefix)) if !matches!(
                prefix.kind(),
                Prefix::DeviceNS(_) | Prefix::Verbatim(_)
            )
        )
        && file.extension().is_some_and(|extension| {
            extension.eq_ignore_ascii_case("epub") || extension.eq_ignore_ascii_case("txt")
        })
}

/// Book paths among the arguments (program name excluded); relative ones belong to `directory`.
pub fn from_args(args: impl IntoIterator<Item = OsString>, directory: &Path) -> Vec<String> {
    args.into_iter()
        .filter_map(|arg| std::path::absolute(directory.join(arg)).ok())
        .filter_map(|path| path.into_os_string().into_string().ok())
        .filter(|path| accepts(path))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arguments_become_absolute_book_paths() {
        let args = [
            "--flag",
            "",
            "book.epub",
            r"..\other\三体.TXT",
            r"D:\Books\a b.Epub",
            r"\\nas\books\c.txt",
            r"D:\Books\scan.pdf",
            r"D:\Books\epub",
            r"\\.\pipe\x.txt",
        ];
        assert_eq!(
            from_args(args.map(OsString::from), Path::new(r"C:\Users\me\in")),
            [
                r"C:\Users\me\in\book.epub",
                r"C:\Users\me\other\三体.TXT",
                r"D:\Books\a b.Epub",
                r"\\nas\books\c.txt",
            ]
        );
    }

    #[test]
    fn queue_drains_in_order_without_duplicates_and_is_bounded() {
        let queue = OpenFiles::default();
        assert!(queue.take().is_empty());
        queue.push(vec!["a".into(), "b".into()]);
        queue.push(vec!["a".into(), "c".into()]);
        assert_eq!(queue.take(), ["a", "b", "c"]);
        assert!(queue.take().is_empty());
        queue.push((0..=MAX_PENDING).map(|i| i.to_string()).collect());
        assert_eq!(queue.take().len(), MAX_PENDING);
    }
}

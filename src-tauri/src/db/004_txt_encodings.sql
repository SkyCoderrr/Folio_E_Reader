-- More TXT encodings. SQLite cannot change a CHECK, so the table is rebuilt with its rows.
ALTER TABLE book_prefs RENAME TO book_prefs_old;
CREATE TABLE book_prefs (                                 -- TXT per-book overrides (FMT-05, FMT-08); null = use global
  book_id             TEXT PRIMARY KEY NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  txt_encoding        TEXT CHECK (txt_encoding IS NULL OR txt_encoding IN
                        ('utf-8', 'utf-16le', 'utf-16be', 'gb18030', 'big5', 'shift_jis', 'euc-kr', 'windows-1252',
                         'euc-jp', 'windows-1251', 'koi8-r', 'windows-1250')),  -- null = auto
  txt_detected_enc    TEXT CHECK (txt_detected_enc IS NULL OR txt_detected_enc IN
                        ('utf-8', 'utf-16le', 'utf-16be', 'gb18030', 'big5', 'shift_jis', 'euc-kr', 'windows-1252',
                         'euc-jp', 'windows-1251', 'koi8-r', 'windows-1250')),
  txt_chapter_regex   TEXT CHECK (txt_chapter_regex IS NULL OR length(txt_chapter_regex) BETWEEN 1 AND 1000),
  txt_heading_max     INTEGER CHECK (txt_heading_max IS NULL OR txt_heading_max BETWEEN 4 AND 100),
  txt_paragraph_mode  TEXT CHECK (txt_paragraph_mode IS NULL OR txt_paragraph_mode IN ('auto', 'line', 'blank'))
) STRICT;
INSERT INTO book_prefs SELECT book_id, txt_encoding, txt_detected_enc, txt_chapter_regex, txt_heading_max, txt_paragraph_mode FROM book_prefs_old;
DROP TABLE book_prefs_old;
PRAGMA user_version = 4;

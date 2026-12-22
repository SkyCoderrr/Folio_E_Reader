-- Highlights and notes. The CHECKs count bytes: SQL cannot count UTF-16 units (db/annotations.rs does).
CREATE TABLE annotations (                                -- highlights; note is null for one without a note
  id             INTEGER PRIMARY KEY AUTOINCREMENT,       -- exposed to the UI as a decimal string
  book_id        TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  section_index  INTEGER NOT NULL CHECK (section_index >= 0),
  start_char     INTEGER NOT NULL CHECK (start_char >= 0),   -- UTF-16 units in the text of the section
  end_char       INTEGER NOT NULL CHECK (end_char > start_char),
  cfi            TEXT,                                    -- EPUB only
  progress       REAL NOT NULL CHECK (progress >= 0 AND progress <= 1),
  chapter_title  TEXT,
  quote          TEXT NOT NULL CHECK (length(CAST(quote AS BLOB)) BETWEEN 1 AND 12000),   -- never rewritten, nor is its context
  prefix         TEXT NOT NULL CHECK (length(CAST(prefix AS BLOB)) <= 192),
  suffix         TEXT NOT NULL CHECK (length(CAST(suffix AS BLOB)) <= 192),
  color          TEXT NOT NULL CHECK (color IN ('amber', 'green', 'blue', 'rose')),
  note           TEXT CHECK (note IS NULL OR length(CAST(note AS BLOB)) BETWEEN 1 AND 60000),
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL                         -- grows with every change; the version annotation_update expects
) STRICT;
CREATE INDEX annotations_book ON annotations(book_id, section_index, start_char);
PRAGMA user_version = 5;

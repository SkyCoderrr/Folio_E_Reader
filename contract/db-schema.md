# Database (contract v0.14.0)

Schema: [`db-schema.sql`](db-schema.sql) (SQLite schema v5, from PRD §9.3, with CHECK constraints added).

## Ownership

- **Only Rust touches the database.** The file is `<profile>\library.db`, opened by `src-tauri/src/db/` with `rusqlite` (bundled SQLite, which has the JSON1 functions used in the CHECKs).
- **The UI never sees SQL, tables or row shapes.** It sees only the contract types (`BookRecord`, `Locator`, `Bookmark`, `TxtBookPrefs`, …) returned by commands. Columns can be renamed or added without touching the UI, as long as the contract types stay the same.
- The schema is in the contract so that both lanes, and Dany_PM, can reason about what is stored (for example what `library_remove` cascades to).

## Mapping to contract types

| Contract | Source |
| --- | --- |
| `BookRecord.id, format, title, author, language, fileName, fileSize, totalChars, progress, addedAt, lastOpenedAt, finishedAt` | `books` columns of the same meaning |
| `BookRecord.readingAgain` | `books.meta_json.readOnAt` later than `finished_at`, and `progress` below 0.995 |
| `BookRecord.finishedAt` rules | `position_save` and `book_set_finished` (commands.md). The "never cleared" comment on `books.finished_at` in the schema predates 0.10.0; it is stored in existing databases and in the immutable migration 001, so it stays. |
| `BookRecord.filePath` | `<current library folder>\` + `books.file_rel_path` |
| `BookRecord.coverPath` | `<profile>\` + `books.cover_rel_path`, or null |
| `BookRecord.fileMissing` | not stored; checked on every read (rule: commands.md › `library_list`) |
| `Locator` (position) | `positions.locator_json` (serde JSON of `Locator`) |
| `ChaptersReadResult.chapterKeys` | `chapter_read.chapter_key`, ordered by `read_at`, then binary key |
| `Bookmark.id` | `bookmarks.id` as a decimal string |
| `Annotation` | `annotations` columns of the same meaning; `anchor` = `section_index, start_char, end_char, cfi, progress, chapter_title`; `id` as a decimal string |
| `AnnotatedBook` | `books.id, title, author` |
| `TxtBookPrefs.encoding` | `book_prefs.txt_encoding`, null → `"auto"` |
| `TxtBookPrefs.detectedEncoding, chapterRegex, headingMaxChars, paragraphMode` | `book_prefs.txt_detected_enc, txt_chapter_regex, txt_heading_max, txt_paragraph_mode` |

`books.meta_json` is Rust-internal and is not exposed in v1. Keys: `publisher`, `description`, `identifiers` (string[]), `series`, `seriesIndex`, and `restrictions: {drm:boolean,fixedLayout:boolean}` (set at import, revalidated as needed on open; DRM takes precedence). `ownFiles` (string[]; filled for the books of version 1 by the migration to schema 4, absent where nothing is known) lists the book files that Folio made and may delete (file-layout.md §2). `txtBasis: {params,encoding,rules?,originals?}` names the TXT preparation (`paramsHash` and the encoding used) that the saved position and bookmarks belong to; `rules` has, by `paramsHash`, the generator, split and paragraph rules of that preparation and of those in `originals`, so that its pages can be made again; its optional `originals` keeps places as they were before the encoding changed, by bookmark id or `position`. `readOnAt` (Unix ms) is when the reader last read on before the end of the book (`position_save`, finished rule); reading on to the end removes it. Unknown keys are ignored.

## Rules

- All eight tables are `STRICT`; text primary keys explicitly require NOT NULL, locator/meta JSON must be objects, and Rust still validates full Locator structure. `bookmarks.id` and `annotations.id` are AUTOINCREMENT so automatically allocated ids are never reused; ids remain decimal strings. Calendar validity and `activeMs <= endedAt - startedAt` require command validation.
- Validate persisted file/cover relative paths against the generated id-based layout before access/deletion; malformed paths return `DB_ERROR`, never escape managed roots. Integer IPC values follow README safe-integer bounds; use checked `u64`↔`i64` DB conversions and reject invalid persisted values as `DB_ERROR`. Reading counts/offsets use UTF-16 units, display bounds use Unicode scalars.
- **Connection pragmas (only after version preflight):** `journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON` (required for the cascades), `busy_timeout = 5000`. Exception: `annotation_add`, `annotation_update`, `annotation_remove` and `annotations_replace` run with `synchronous = FULL`, set before their transaction and back to `synchronous = NORMAL` after it, also when they fail. With NORMAL, SQLite may lose the last commits in a power cut; a note that was reported as saved must survive one.
- **Writes:** every command that writes more than one row uses one transaction. Rust serializes writers (one writer connection).
- **Cascades:** deleting a `books` row deletes its `book_prefs`, `positions`, `bookmarks`, `annotations`, `sessions`, `chapter_read` and `epub_section_chars` rows (`library_remove`).

## Migration policy

- The version lives in `PRAGMA user_version`. Schema v5 = `user_version` 5. Immutable numbered migrations are in `src-tauri/src/db/migrations.rs` as an ordered list, separate from the latest `db-schema.sql` snapshot. Migration *N* takes the DB from `N−1` to `N`.
- At startup inspect an existing DB read-only for `user_version` before write-capable initialization or any mutating pragma (including WAL). For an older DB, make `library.db.bak-v<old>-<unixMs>` using SQLite backup API (`rusqlite` backup feature); file-layout.md §1 has the names, how many stay and the daily copies. Apply each pending migration in its own transaction, setting `user_version` within it. Only the failing step rolls back; completed steps remain. Migration/open failure leaves the shell/settings usable with DB commands disabled (`DB_ERROR`), rather than silently aborting window creation.
- `user_version` > latest (a DB from a newer build) → never open it for writing and never downgrade. Every DB-backed command rejects with `DB_VERSION_UNSUPPORTED`.
- Migrations are **forward-only and additive where possible**. Dropping or repurposing a column needs a new table plus a copy, inside the migration.
- Any schema change is a contract change: update `db-schema.sql` (as the full latest schema), add the migration step to this file, and add a README changelog entry.

## Migration log

| user_version | Contract | Change |
| --- | --- | --- |
| 1 | 0.2.0 | Initial, pre-implementation schema (PRD §9.3) with CHECKs, STRICT tables, explicit non-null keys, object JSON and non-reused bookmark ids. |

| 2 | 0.6.0 | Add chapter_read and ordering index; preserve all existing rows. |
| 3 | 0.9.0 | Add epub_section_chars. |
| 4 | 0.10.0 | Rebuild book_prefs with all its rows: its encoding CHECKs also allow euc-jp, windows-1251, koi8-r and windows-1250. |
| 5 | 0.11.0 | Add annotations and its index; nothing existing changes. |

## Read chapters

`ChaptersReadResult.chapterKeys` comes from `chapter_read.chapter_key` ordered by `read_at ASC, chapter_key COLLATE BINARY ASC`. The composite primary key makes marking idempotent, preserving the first read timestamp. Keys are opaque non-empty strings of at most 512 UTF-8 bytes; SQL also checks byte length. The UI owns stable TOC key construction (lane B documents its scheme); Rust never parses or normalizes keys, except that `txt_prepare` adds the key of the chapter that now holds a TXT mark (`t:<encoding>@<startChar>`, same encoding) when the pages change. The old key stays. No unmark in v1.

## Highlights and notes

Added in v5 (migration 005). `quote`, `prefix` and `suffix` are written once. The place columns change only through `annotation_update`: `txt_prepare`, encoding changes and folder moves leave the table alone, unlike `positions` and `bookmarks`. `updated_at` grows with every change and serves as the row version. SQL cannot count UTF-16 units, so its CHECKs bound the UTF-8 bytes (3 per unit at most) and Rust enforces the limits of commands.md.

## Stats (M8)

Stats introduced in schema v1; no stats migration needed since. sessions.chars_advanced stores input charsRead and returns as aggregate chars. Save-time local days, proportional splitting, filtering and rolling speed are specified in commands.md. book_set_total_chars updates existing books.total_chars. Query metadata comes from books; time and character aggregates come from sessions.

## EPUB section measurement cache
Migration 003 adds epub_section_chars, keyed by book_id with removal cascade. file_hash is the full BLAKE3 content digest; metrics_json stores EpubSectionChars. book_open only returns a matching digest. Null sections retain partial success and are retried on the next open. Prior migrations remain immutable. No settings schema change.

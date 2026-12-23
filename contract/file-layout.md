# File layout (contract v0.13.0)

Source: PRD §9.1, §10.2, §12.1, §12.5. Windows 11 only.

## 1. Profile root

```
profileDir = E_READER_PROFILE_DIR   if the variable is present and valid (isTestProfile = true)
           = %APPDATA%\com.dany.ereader\   only if the variable is absent (isTestProfile = false)
```

- Resolved **once** in Rust at startup (`src-tauri/src/profile.rs`), required to be an absolute local path suitable for SQLite WAL and WebView2, created if missing and canonicalized once (including equivalent path spellings), and logged at `info` ("profile: <path> (test: true|false)").
- **Every persisted file of the app lives under `profileDir`**, except the book copies in the library folder (§2). App-controlled persistence and the WebView2 user-data folder stay here; shared WebView2 runtime/Windows maintenance writes are outside this guarantee.
- If `E_READER_PROFILE_DIR` is present but empty, whitespace-only, invalid, UNC/network-backed, or cannot be created or written, the app logs the error, shows a native error message box, and exits with code 2. It **never** falls back to the real profile.

```
<profileDir>\
  settings.json                    settings (settings.md); atomic via settings.json.tmp → rename
  settings.json.tmp                transient
  settings.json.bak-<unixMs>       the file as it was before a repair, migration or downgrade load left something out; the last 3 stay (settings.md §3)
  settings.json.corrupt-<unixMs>   unparseable settings moved aside
  window-state.json                window size, position, maximized state, monitor (window-state plugin, path pinned here)
  import-journal.json              app-created staging/publish ownership for crash recovery
  import-journal.json.corrupt-<unixMs>  a journal that is not valid, or names a file Folio did not make, moved aside at startup
  folder-move.json                 an unfinished move of the books to another library folder (§2); atomic via folder-move.json.tmp
  library.db                       SQLite (WAL) + library.db-wal, library.db-shm (db-schema.md)
  library.db.bak-<YYYY-MM-DD>      daily copy of library.db; the last 3 stay (below)
  library.db.bak-v<N>-<unixMs>     copy made before a DB migration from version N; the last 3 stay (below)
  library.db.copy.tmp              transient: a copy until it is complete
  library\covers\<id>.jpg          cover thumbnails: 300 px wide JPEG, quality 85
  cache\txt\<id>\<paramsHash>\     decoded TXT (M4): manifest.json + s0001.html, s0002.html, …; rebuildable, safe to delete
  logs\                            rotating logs (tauri-plugin-log): e_reader.log, at most 5 files × 1 MB
  webview\                         WebView2 user-data folder (cache, cookies; nothing durable is kept here by design)
```

- **Copies of the library.** `library.db` holds positions, bookmarks, highlights, notes and statistics, which cannot be made again. The background upkeep makes `library.db.bak-<YYYY-MM-DD>` (local date) with SQLite's backup API, unless that day has one, so at most one a day. It looks right after startup and then about once an hour until Folio closes, so a Folio that is only hidden for days makes one every day. It reads through a connection of its own and delays neither startup nor a save. A copy gets its name only once it is complete and `PRAGMA quick_check` finds it sound, and only then the oldest beyond three is deleted. So a damaged library, a full disk or a failed write replaces no earlier copy; the log says why there is no new one. A library without books is not copied. The copies hold no book files, covers or settings.
- **Before a migration** the library is copied to `library.db.bak-v<N>-<unixMs>`, a new name each time. Without that copy it is not migrated. The oldest beyond three are deleted once the migration has succeeded. `library.db.bak-v<N>`, without a time, is from a build before 0.13.0: Folio neither replaces nor deletes it.
- **To put a copy back:**
  1. Quit Folio with Quit in the tray menu; closing the window with the boss key only hides it.
  2. In the profile (`%APPDATA%\com.dany.ereader`), move `library.db`, `library.db-wal` and `library.db-shm` to another folder. The last two may be absent. They must not stay: SQLite would add their contents to the copy and damage it.
  3. Copy the wanted `library.db.bak-…` and name the new file `library.db`.
  4. Start Folio. An older version of the library is migrated as usual. Books added since the copy are missing from the list; their files are still in the library folder, and adding them again brings them back without their notes.
- **Import journal.** One that is moved aside is replaced by an empty one, and nothing it names is deleted. Files that an interrupted import left then stay in the library folder. A journal that exists but cannot be read (locked, no permission) is not touched: imports and folder changes are refused until a start that can read it.
- Resolve the profile before any persistence plugin or window. Disable config-driven window auto-creation; create `main` programmatically after settings resolution with absolute `WebviewWindowBuilder::data_directory(profileDir.join("webview"))`. Pin logging to `TargetKind::Folder { path: profileDir.join("logs"), ... }` and window-state to `<profile>/window-state.json`; never rely on plugin default paths. Restore size/position/maximized state, never hidden/minimized/fullscreen state.
- **Asset-protocol scope** (commands.md › Book bytes): the configured scope is empty. The covers folder is granted once, at startup (the folder itself, not recursively), because the library shows covers before any book is opened. A library copy is granted as a single file by `book_open`, and the TXT-cache directory of a book (not recursive) by `txt_prepare`. Nothing else under the profile can be read by the webview.
- In a test profile, the default library folder is `<profileDir>\library\`, which also holds `covers\`. That is harmless: book copies are flat `<id>.epub|.txt` files, and nothing in `covers\` matches that pattern. Rust uses DB rows and its import ownership journal for managed-file recovery; a hash-shaped name alone never establishes ownership.

## 2. Library folder (owner decision 2026-11-09)

```
libraryDir = settings.library.folder                       if non-null
           = <Documents known folder>\E_Reader Library      if null and not a test profile
           = <profileDir>\library                           if null and a test profile
```

- "Documents known folder" = `FOLDERID_Documents` via `SHGetKnownFolderPath` (Tauri `document_dir()`), so redirected and OneDrive Documents folders work.
- Created lazily, by the first import (or by `library_set_folder`). Startup never creates it.

```
<libraryDir>\
  <id>.epub | <id>.txt             book copies; <id> = first 32 lowercase hex chars of BLAKE3(file bytes); ext lowercase
  .<id>.<ext>.part                 staged bytes, validated/flushed before publish
  .import-<pid>-<seq>.tmp          per-import staging file (journal-owned; removed on success or by recovery at startup)
  .move-<id>.<ext>.tmp             a book on its way here from another volume, renamed to <id>.<ext> once complete; in an old folder, a moved book just before it is deleted
  <name>.bak-<unixMs>              a file that import found under a name it needed, set aside; never deleted by Folio
  .ereader-probe-<pid>-<unixMs>    empty; created and removed at once by library_set_folder and by each pass of an unfinished move
```

- Only book files and the files above live here. The DB, settings, positions, covers, cache and logs stay in the profile.
- Rust deletes a file here through `library_remove`, journal-backed interrupted-import cleanup, or a folder move (the old copies of a book, once a complete one is in the new folder; exceptions below). All of these act only on a book's own names (`<id>.<ext>` and the temporary names above), and only on the files that Folio made itself (next point). Other files are not deleted or rewritten. A file in the way of a name that import needs, for example a damaged copy or an unrelated file with a hash-shaped name, is renamed to `<name>.bak-<unixMs>` (`<unixMs>` counts up until the name is free). Original files outside the library are never touched (LIB-03, LIB-08).
- **Own files.** `books.meta_json.ownFiles` lists the absolute paths of the files that Folio wrote for a book, in this and earlier library folders. Import and moves add a file after they wrote it, and moves drop one they took away. A file that is not in the list is never deleted, and a move copies it and leaves it in place: a copy that was already there when the book was added (for example after a lost profile), one that other software put there, or one in an old folder. When the user adds a file named `<id>.<ext>` for a book that is in the library, the list is emptied first, since that file may be one of them. Version 1 (database schema 3 and older) had no list, but it never took over a file that was already there. So the migration to schema 4 lists `<libraryDir>\<id>.<ext>` for every book whose file is there, or whose folder cannot be read at that moment. After a folder change without a move that file may be a copy the user made by hand; nothing shows this, and it counts as Folio's, as it did in version 1. A book without a list (its file was missing at that moment, or an unreleased build added it) has its file moved as before, still without a list, and not deleted when the book is removed. When a check or a write fails, the file stays.
- **Probe.** `.ereader-probe-<pid>-<unixMs>` shows that the chosen folder can be written, and whether it is an old folder under another name: the probe then appears under the old name too. The name is new each time, so that no network cache answers for it. It is repeated right before `library_set_folder` moves books, when an unfinished move continues, and when `book_open` fetches a book.
- **When a move deletes.** Only in an old folder that answered and did not show the probe. One that cannot be reached or checked stays in the record, and nothing in it is touched until a later pass can check it. File ids alone are not trusted, since a file server may report a different volume for each share. So an old copy is also first renamed to `.move-<id>.<ext>.tmp` in its folder, and deleted only if the book in the library can still be opened; otherwise it gets its name back.
- **Unfinished moves.** `<profileDir>\folder-move.json` is `{ "from": [AbsPath, …], "to": AbsPath, "kept"?: [BookId, …] }`: every old folder that may still hold books, the latest first, and the folder they belong in. `kept` lists the books whose complete copy was in the new folder before Folio moved anything there; their old files stay and do not count as unfinished. There are several when the folder was changed again before a move was complete. It is written before the new folder is saved and before any book moves, and removed when no old folder holds a book any more (an old folder that cannot be reached counts as holding every book that has not arrived). A kept book that is not in the current folder is copied there from an old one. The record applies while the library folder is `to` or one of `from`: the background upkeep after startup then continues the move into the current folder, and `book_open` fetches a waiting book first. `library_remove` also deletes the book's own files in the old folders, except those of a kept book. While the library is in any other folder, the user has left the old folders as they are, and nothing in them is touched. The next move from there to a folder outside the record replaces it: a book that exists only in one of those old folders is not fetched, and is reported as failed. A move from there to a folder of the record keeps its old folders, so that the books still waiting in them arrive too.

## 3. Single instance

- One instance per **profile** (WIN-05, PRD §12.5). The key is `com.dany.ereader.` + the first 16 hex chars of BLAKE3(UTF-8 of the lowercased canonical `profileDir`).
- Retain bundle identifier `com.dany.ereader`. Use a `Local\<profile-key>` named mutex (the key above) scoped to the same Windows logon session, held until exit, plus a bounded current-user handoff channel with current-user access control. Do not register the stock identifier-wide single-instance plugin.
- A second launch with the same canonical profile signals show + unminimize + focus, emits `boss://shown { source: "secondInstance" }` if previously hidden, and exits 0. It also hands over the absolute `.epub`/`.txt` paths of its command line, resolved against its own working directory (`app_take_open_files`). The channel accepts exactly two messages: a fixed show request, and a show request with a length-checked UTF-8 path list of at most 128 KiB; anything else is ignored. Queue a pending show request if `main` does not exist yet. Different profiles run independently and never focus the owner's window.

## 4. Test-profile rules (PRD §12.5)

- Every automated test and every agent-launched app sets `E_READER_PROFILE_DIR` to a fresh folder, for example `%TEMP%\e_reader_test\<run-id>`. `npm run dev:test` and the e2e runners do it automatically. `cargo test` uses temp dirs (`tempfile`) and passes the path explicitly, without relying on process-wide environment variables.
- In a test profile: `isTestProfile = true`; the library folder defaults to `<profileDir>\library`; `bossKey.enabled` defaults to `false` (settings.md §2); the single-instance key differs from the owner's.
- Agents never read or modify `%APPDATA%\com.dany.ereader\` or `Documents\E_Reader Library`. The tauri-driver smoke suite asserts that neither was created or modified.

## 5. Repository layout and lane ownership

```
E_Reader/
├─ contract/                       THIS contract                               Dany_PM (read-only for agents)
│  └─ examples/                    <command>.json and _events.json             Dany_PM
├─ docs/                           PRD, stories, docs/decisions/ADR-NNN-*.md    Dany_PM (ADRs are written by the lane that runs the spike)
├─ .agent-logs/conversation.md     append-only agent log                        everyone (append only)
├─ vendor/foliate-js/              git submodule, pinned; never edited          Claude Code adds and pins it (M0.3)
├─ vendor/README.md                pinned commit + licence                      Claude Code
├─ src/                            React + TS (PRD §10.2 tree)                  Claude Code
│  └─ ipc/                         commands.ts, events.ts, mocks/              Claude Code
├─ index.html, package.json, package-lock.json, vite.config.ts, tsconfig*.json,
│  eslint/prettier config, vitest config                                        Claude Code
├─ tests/e2e/                      Playwright against Vite + IPC mocks          Claude Code
├─ tests/smoke/                    tauri-driver smoke suite (real app, temp profile)   Claude Code (Codex keeps it green)
├─ tests/fixtures/epub/            public-domain EPUB fixtures (PRD §14.5)      Claude Code
├─ tests/fixtures/txt/             TXT fixtures + generated encodings           Codex
├─ tests/fixtures/cjk/             CJK typography page                          Claude Code
├─ scripts/fixtures/               fixture generator (transcodes TXT corpus)    Codex
├─ src-tauri/                      Rust/Tauri (PRD §10.2 tree)                  Codex
│  ├─ Cargo.toml, Cargo.lock, build.rs, tauri.conf.json, capabilities/, icons/
│  ├─ src/contract/                pasted from contract/rust-types.md
│  ├─ src/settings/                load, write, migrations.rs (settings.md)
│  ├─ src/db/                      mod.rs, migrations.rs, repo.rs
│  └─ tests/                       contract tests (examples round-trip), integration tests
├─ .gitignore, .gitattributes, README.md                                        Dany_PM (agents propose changes in the log)
```

Rules:
- A lane edits only paths it owns. Shared needs (for example a `package.json` script that runs `cargo`) are requested in the log.
- **The contract files are build inputs and are never copied.** The UI imports `contract/types.ts` (tsconfig path alias `@contract/*`) and reads `contract/examples/*.json` and `contract/settings.defaults.json` directly. Rust embeds `contract/settings.defaults.json` with `include_str!`, and its contract tests read `contract/examples/`. `contract/rust-types.md` is the one exception: Codex pastes its code block into `src-tauri/src/contract/` and keeps it identical.
- Nothing under a test profile, `target/`, `node_modules/` or `dist/` is committed (see `.gitignore`).

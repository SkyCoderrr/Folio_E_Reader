# Folio

A lean, keyboard-first e-book reader for Windows, built for long reading sessions on wide screens. It reads EPUB and TXT, including Chinese books in UTF-8, GBK or Big5.

## Features

- Smooth scroll or paged reading, in a single column (default) or an optional two-page spread
- Typography controls: fonts (Sitka Text, Microsoft YaHei and others), size, spacing and width, plus light, sepia and dark reading themes and themes of your own, which can be edited later
- Table of contents that remembers which chapters you've read and where you left off
- Optional progress readout (percentage and/or chapter) that stays visible while the chrome is hidden
- Remembers your position in every book, with bookmarks and reading stats
- Highlights in four colours and notes, in each book and for the whole library, with export as Markdown
- Search in the whole book, or only in what you have read so far: "Earlier mentions" shows where a name first appeared without giving away what comes later
- Go to any chapter, percentage or bookmark, and back again to where you were
- Copy a passage with its author, title and chapter, or keep it beside the page while you read on
- Footnotes open in place, pictures open larger
- Interface colours that follow the theme of the open book, and stay readable with colours of your own
- Frameless window with auto-hiding chrome, Snap Layouts, and true fullscreen (F11)
- Boss key (Ctrl+Alt+B, rebindable) and tray icon
- Local library: imported books are copied into `Documents\E_Reader Library`

## Keyboard

| Key | Action |
| --- | --- |
| ↑ / ↓, PgUp / PgDn, Space | Scroll or turn page |
| Click in the page margin, swipe, or mouse wheel | Turn page (Paged and two-page view) |
| Home / End | Start / end of chapter |
| Ctrl+Home / Ctrl+End | Start / end of book |
| Ctrl+F, then F3 / Shift+F3 | Search in the book, next / previous match |
| Ctrl+G | Go to a chapter, a percentage, a contents number (#12) or a bookmark (@) |
| Shift+arrow keys | Select text: begins with the first word on the page; the arrows alone then move it, Esc drops it |
| Ctrl+Shift+H / Ctrl+Shift+N | Highlight the selected text, or the search match on the page / write a note |
| N | Highlights and notes of this book |
| Alt+← / Alt+→, the mouse's side buttons | Back to the previous place / forward again |
| T / Ctrl+B | Contents / bookmarks |
| H | Keep the toolbar visible, or let it hide again |
| Ctrl+D | Add or remove a bookmark |
| Ctrl+Z | Undo, while the message that offers it is shown |
| A | Appearance: text, spacing, themes |
| M / D | Switch scroll and paged / one and two pages |
| S | Start or stop auto-scroll |
| Ctrl++ / Ctrl+- / Ctrl+0 | Larger / smaller / default text |
| Ctrl+W | Leave the book, back to where it was opened: the library, Highlights and notes, or Reading stats |
| Ctrl+W, Alt+←, mouse Back button | One step back in Highlights and notes, Reading stats and Settings |
| F11 | Fullscreen |
| Ctrl+, | Open or close Settings |
| Esc | One step per press: close what is on top, clear the selection or the search, leave the screen, exit fullscreen |
| Ctrl+Alt+B | Boss key (hide/show) |

Most shortcuts can be changed in Settings, under Keyboard.

## Tech stack

[Tauri v2](https://tauri.app) (Rust) with React, TypeScript and Vite. Rendering uses [foliate-js](https://github.com/johnfactotum/foliate-js), and data is stored in SQLite. Folio keeps dated copies of the library beside it; `contract/file-layout.md` says where they are and how to put one back. The frontend and backend share a versioned contract in `contract/`.

## Build

Requirements: Windows 10/11, Node.js 20+, Rust (stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```powershell
git clone --recurse-submodules https://github.com/SkyCoderrr/Folio_E_Reader.git
cd Folio_E_Reader
npm install
npm run check        # lint, types, Vitest and Rust tests
npm run build:test   # release build using an isolated test profile
```

To run with a throwaway profile, so your real library and settings are never touched:

```powershell
$env:E_READER_PROFILE_DIR="$PWD\.test-profile\manual"
.\src-tauri\target\release\e-reader.exe
```

### Versions

`npm run set-version 1.2.0` sets the version everywhere it is kept; what changed goes into
[CHANGELOG.md](CHANGELOG.md). Every installer that is handed out gets a version of its own: the last
number for fixes, the middle one for new features.

## Project layout

```
src/         React UI (reader, library, settings)
src-tauri/   Rust backend (window, library, import, SQLite)
contract/    Shared frontend/backend contract
tests/       Fixtures
vendor/      foliate-js (git submodule)
```

## License

[MIT](LICENSE)
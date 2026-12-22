# Folio

A lean, keyboard-first e-book reader for Windows, built for long reading sessions on wide screens. It reads EPUB and TXT, including Chinese books in UTF-8 or GBK.

## Features

- Smooth scroll or paged reading, in a single column (default) or an optional two-page spread
- Typography controls: fonts (Sitka Text, Microsoft YaHei and others), size, spacing and width, plus light, sepia and dark reading themes and themes of your own, which can be edited later
- Table of contents that remembers which chapters you've read and where you left off
- Optional progress readout (percentage and/or chapter) that stays visible while the chrome is hidden
- Remembers your position in every book, with bookmarks and reading stats
- Highlights in four colours and notes, in each book and for the whole library, with export as Markdown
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
| Ctrl+G | Go to a chapter, a percentage, a contents number (#12) or a bookmark (@) |
| Shift+arrow keys | Select text: begins with the first word on the page; the arrows alone then move it, Esc drops it |
| Ctrl+Shift+H / Ctrl+Shift+N | Highlight the selected text, or the search match on the page / write a note |
| N | Highlights and notes of this book |
| F11 | Fullscreen |
| Esc | Close panel or exit fullscreen |
| Ctrl+Alt+B | Boss key (hide/show) |

## Tech stack

[Tauri v2](https://tauri.app) (Rust) with React, TypeScript and Vite. Rendering uses [foliate-js](https://github.com/johnfactotum/foliate-js), and data is stored in SQLite. The frontend and backend share a versioned contract in `contract/`.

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
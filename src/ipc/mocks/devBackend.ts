/**
 * Dev-only stateful backend for a plain browser (`npm run dev` without Tauri, and the browser smoke
 * tests). Unlike the contract-example mocks it behaves like the app: the fixture books open, and
 * positions, bookmarks, settings and window state persist for the life of the page.
 *
 * URL flags: ?empty (no books) ?few (fixtures only) ?fail (startup error) ?slow (300 ms latency)
 * ?exportcancel ?exportfail (what the save dialog of text_export ends in)
 * ?settings=<json> (merge patch over the defaults). `window.__folioDev` exposes emit/calls/state.
 */
import { mockConvertFileSrc, mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import defaults from '../../../contract/settings.defaults.json';
import type {
  AppError,
  Bookmark,
  BookRecord,
  BossKeyStatus,
  EpubSectionChars,
  EventName,
  EventPayload,
  Locator,
  Settings,
  TxtBookPrefs,
  TxtManifest,
  WindowState,
} from '@contract/types';
import { CONTRACT_VERSION } from '@contract/types';
import { mergePatch, isObject, prune } from '../../state/appearance';
import { sampleBooks } from '../../dev/sampleBooks';
import { createAnnotationStore } from './annotationStore';
import { overTheWire } from './wire';

const DAY = 86_400_000;
const LIB = 'C:\\Folio Dev\\library';
const fail = (code: AppError['code'], message: string, details?: unknown): never => {
  throw { code, message, ...(details === undefined ? {} : { details }) };
};
const hexId = (n: number) => n.toString(16).padStart(32, '0');

const FIXTURES: [file: string, title: string, author: string | null, lang: string, size: number][] = [
  ['alice.epub', "Alice's Adventures in Wonderland", 'Lewis Carroll', 'en', 189_249],
  ['pride-and-prejudice.epub', 'Pride and Prejudice', 'Jane Austen', 'en', 609_138],
  ['xiyouji-ch1-3.epub', '西游记（选）', '吴承恩', 'zh-Hans', 33_819],
  ['xiyouji-ch1-5-utf8.txt', '西游记', null, 'zh-Hans', 104_889],
];

function fillDefaults(value: Record<string, unknown>, fallback: Record<string, unknown>) {
  const out = structuredClone(value);
  for (const [key, item] of Object.entries(fallback)) {
    const own = out[key];
    if (own === undefined) out[key] = structuredClone(item);
    else if (isObject(item) && isObject(own)) out[key] = fillDefaults(own, item);
  }
  return out;
}

/** Same rule as Rust (commands.md, position_save): reopening shifts the anchor by up to a page. */
function finishedAfter(b: BookRecord, from: Locator | undefined, to: Locator): number | null {
  if (to.progress >= 0.995) return !from || from.progress < 0.995 ? (b.finishedAt ?? Date.now()) : b.finishedAt;
  if (!from || to.progress >= 0.95) return b.finishedAt;
  const txt = from.globalCharOffset !== null && to.globalCharOffset !== null;
  const step = txt ? to.globalCharOffset! - from.globalCharOffset! : to.charOffset - from.charOffset;
  const moved = (!txt && from.sectionIndex !== to.sectionIndex) || step > 100 || step < -4096;
  return moved ? null : b.finishedAt;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const localDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function installDevBackend() {
  const flags = new URLSearchParams(location.search);
  const now = Date.now();
  const calls: { command: string; args: unknown }[] = [];
  const files = new Map<string, string>(); // absolute path -> URL
  let books: BookRecord[] = FIXTURES.map(([fileName, title, author, language, fileSize], i) => {
    const id = hexId(i + 1);
    const format = fileName.endsWith('.epub') ? ('epub' as const) : ('txt' as const);
    const filePath = `${LIB}\\${id}.${format}`;
    files.set(filePath, `/tests/fixtures/${fileName}`);
    return {
      id, format, title, author, language, fileName, filePath, fileSize,
      fileMissing: false, coverPath: null, totalChars: null,
      progress: 0, addedAt: now - (i + 1) * DAY, lastOpenedAt: null, finishedAt: null,
    };
  });
  if (!flags.has('few'))
    books.push(
      ...sampleBooks(now).map((b, i) => ({ ...b, totalChars: b.lastOpenedAt ? 300_000 + i * 20_000 : null, id: hexId(100 + i), filePath: `${LIB}\\${hexId(100 + i)}.${b.format}` })),
    );
  if (flags.has('empty')) books = [];

  const profileDefaults = structuredClone(defaults) as unknown as Record<string, unknown>;
  let settings = fillDefaults(
    mergePatch(profileDefaults, JSON.parse(flags.get('settings') ?? '{}')) as Record<string, unknown>,
    profileDefaults,
  ) as unknown as Settings;
  const positions = new Map<string, Locator>();
  const readChapters = new Map<string, string[]>();
  const metrics = new Map<string, EpubSectionChars>();
  const prefs = new Map<string, TxtBookPrefs>();
  let bookmarks: Bookmark[] = [];
  let bookmarkId = 1;
  const annotations = createAnnotationStore(() => books);
  const exports: { name: string; text: string }[] = [];
  let win: WindowState = {
    maximized: false, minimized: false, fullscreen: false, focused: true, visible: true,
    scaleFactor: window.devicePixelRatio,
  };
  const boss = (): BossKeyStatus => ({ ...settings.bossKey, registered: settings.bossKey.enabled, error: null });

  const handlers = new Map<string, Map<number, number>>();
  let nextId = 1;
  const internals = () =>
    (window as unknown as {
      __TAURI_INTERNALS__: { runCallback(id: number, value: unknown): void; convertFileSrc(p: string): string };
    }).__TAURI_INTERNALS__;
  const raw = (name: string, payload: unknown) => {
    for (const [id, callback] of handlers.get(name) ?? [])
      internals().runCallback(callback, { event: name, id, payload: structuredClone(payload) });
  };
  const emit = <E extends EventName>(name: E, payload: EventPayload<E>) => raw(name, payload);
  const setWindow = (patch: Partial<WindowState>) => {
    win = { ...win, ...patch };
    emit('window://state-changed', win);
  };
  const book = (id: unknown) =>
    books.find((b) => b.id === id) ?? fail('BOOK_NOT_FOUND', 'No such book', { bookId: id });
  const updateBook = (id: unknown, patch: Partial<BookRecord>) => {
    books = books.map((b) => (b.id === id ? { ...b, ...patch } : b));
    return book(id);
  };
  const defaultPrefs = (): TxtBookPrefs => ({
    encoding: 'auto', detectedEncoding: null, chapterRegex: null, headingMaxChars: null, paragraphMode: null,
  });

  async function splitTxt(id: string, regex?: string, maxChars?: number) {
    const b = book(id);
    const url = files.get(b.filePath) ?? fail('BOOK_FILE_MISSING', 'Missing');
    const text = (await (await fetch(url)).text()).replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
    const p = prefs.get(id) ?? defaultPrefs();
    const heading = new RegExp(regex ?? p.chapterRegex ?? settings.txt.chapterRegex, 'u');
    const limit = maxChars ?? p.headingMaxChars ?? settings.txt.headingMaxChars;
    const sections: { title: string; lines: string[]; startChar: number }[] = [];
    let at = 0;
    let wrapped = false;
    for (const line of text.split('\n')) {
      if (line.trim() && [...line.trim()].length <= limit && heading.test(line))
        sections.push({ title: line.trim(), lines: [], startChar: at });
      else if (line.trim()) {
        if (!sections.length) sections.push({ title: b.title, lines: [], startChar: 0 });
        // Rust joins hand-wrapped lines (txt/paragraphs.rs); this covers the wrapped Chinese fixture.
        const lines = sections.at(-1)!.lines;
        if (wrapped && lines.length && !/^[ \t\u3000]/.test(line)) lines.push(lines.pop()! + line.trim());
        else lines.push(line.trim());
      }
      wrapped = line.trim().length >= 33;
      at += line.length + 1;
    }
    return { sections, total: text.length, lang: b.language ?? 'zh-Hans' };
  }

  async function prepareTxt(id: string): Promise<TxtManifest> {
    const { sections, total, lang } = await splitTxt(id);
    return {
      bookId: id, encoding: 'utf-8', detectedEncoding: 'utf-8', lang, totalChars: total,
      sections: sections.map((s, index) => {
        const path = `${LIB}\\cache\\${id}\\s${index}.html`;
        const old = files.get(path);
        if (old) URL.revokeObjectURL(old);
        const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"></head><body><h2>${escapeHtml(s.title)}</h2>${s.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}</body></html>`;
        files.set(path, URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' })));
        return {
          index, title: s.title, path, startChar: s.startChar,
          chars: (sections[index + 1]?.startChar ?? total) - s.startChar,
        };
      }),
    };
  }

  /** As the backend counts it (db/stats.rs): the pictures of an EPUB move its progress, but are no text. */
  const charsLeft = (b: BookRecord): number | null => {
    const measured = b.format === 'epub' ? metrics.get(b.id)?.sectionChars : undefined;
    const total = measured?.every((n) => n !== null) ? measured.reduce((sum, n) => sum! + n!, 0) : b.totalChars;
    const at = b.format === 'epub' ? positions.get(b.id)?.globalCharOffset : undefined;
    if (total === null || total === undefined) return null;
    return b.progress >= 1 ? 0 : Math.max(0, Math.round(typeof at === 'number' ? total - at : total * (1 - b.progress)));
  };

  const patchSettings = (patch: unknown) => {
    const regex = (patch as { txt?: { chapterRegex?: string | null } }).txt?.chapterRegex;
    try {
      if (regex) new RegExp(regex, 'mu');
    } catch {
      fail('SETTINGS_INVALID', 'Invalid settings', {
        issues: [{ path: 'txt.chapterRegex', message: 'Invalid regular expression' }],
      });
    }
    const updated = mergePatch(settings, patch) as unknown as Record<string, unknown>;
    settings = fillDefaults(updated, profileDefaults) as unknown as Settings;
    settings.styleOverrides = prune((updated.styleOverrides ?? {}) as Record<string, unknown>) as Settings['styleOverrides'];
    return settings;
  };

  const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
    'plugin:event|listen': ({ event, handler }) => {
      const id = nextId++;
      const group = handlers.get(String(event)) ?? new Map<number, number>();
      group.set(id, handler as number);
      handlers.set(String(event), group);
      return id;
    },
    'plugin:event|unlisten': ({ event, eventId }) => void handlers.get(String(event))?.delete(eventId as number),
    app_info: () => ({
      appVersion: '0.0.0-dev', contractVersion: CONTRACT_VERSION, profileDir: 'C:\\Folio Dev',
      libraryDir: settings.library.folder ?? LIB, libraryOffline: flags.has('offline'),
      isTestProfile: true, isDebugBuild: true, titleBarMode: settings.window.titleBar,
    }),
    app_quit: () => null,
    app_quit_cancel: () => null,
    window_get_state: () => win,
    window_minimize: () => null,
    window_toggle_maximize: () => (setWindow({ maximized: !win.maximized }), null),
    window_start_drag: () => null,
    window_start_resize: () => null,
    // The browser has no native overlay, so the buttons use their own click handlers.
    window_set_caption_rects: () => fail('NOT_IMPLEMENTED', 'No native frame in the browser'),
    window_show_system_menu: () => null,
    window_set_background: ({ color }) =>
      /^#[0-9a-f]{6}$/i.test(String(color)) ? null : fail('INVALID_ARGUMENT', 'Expected #RRGGBB'),
    open_external_url: () => null, // recorded in __folioDev.calls
    app_take_open_files: () => [],
    window_set_fullscreen: ({ fullscreen }) => (setWindow({ fullscreen: !!fullscreen }), null),
    settings_get: () => (flags.has('fail') ? fail('IO_ERROR', 'Dev startup failure') : settings),
    settings_patch: ({ patch }) => patchSettings(patch),
    settings_set: ({ settings: next }) => (settings = next as Settings),
    fonts_list: () => [
      { family: 'Georgia', localizedFamilies: [], cjk: false, weights: [400, 700] },
      { family: 'Microsoft YaHei', localizedFamilies: ['微软雅黑'], cjk: true, weights: [300, 400, 700] },
      { family: 'Segoe UI', localizedFamilies: [], cjk: false, weights: [300, 400, 600, 700, 900] },
      { family: 'SimSun', localizedFamilies: ['宋体'], cjk: true, weights: [400] },
      { family: 'Sitka Text', localizedFamilies: [], cjk: false, weights: [400, 700] },
    ],
    dialog_pick_books: () => [],
    dialog_pick_folder: () => 'C:\\Folio Dev\\other library',
    library_import: ({ jobId, paths }) => {
      const list = paths as string[];
      list.forEach((path, index) =>
        setTimeout(() => {
          const fileName = path.split('\\').pop()!;
          const added: BookRecord = {
            ...structuredClone(sampleBooks()[0]!), id: hexId(5000 + Math.floor(Math.random() * 1e9)),
            title: fileName.replace(/\.\w+$/, ''), fileName, addedAt: Date.now(), lastOpenedAt: null, progress: 0,
          };
          books = [added, ...books];
          emit('import://item', {
            jobId: String(jobId), index, total: list.length, path, fileName, outcome: 'added', book: added, error: null,
          });
          if (index === list.length - 1)
            emit('import://done', { jobId: String(jobId), total: list.length, added: list.length, duplicates: 0, unsupported: [], failed: [] });
        }, 400 * (index + 1)),
      );
      return null;
    },
    library_list: () => books,
    book_get: ({ bookId }) => book(bookId),
    library_remove: ({ bookIds }) => {
      const ids = new Set(bookIds as string[]);
      const removedIds = books.filter((b) => ids.has(b.id)).map((b) => b.id);
      books = books.filter((b) => !ids.has(b.id));
      bookmarks = bookmarks.filter((b) => !ids.has(b.bookId));
      annotations.dropBooks(ids);
      return { removedIds, fileErrors: [], keptFiles: [] };
    },
    book_open: ({ bookId }) => {
      const b = book(bookId);
      if (!files.has(b.filePath)) fail('BOOK_FILE_MISSING', 'Sample entry without a file', { bookId });
      return {
        book: updateBook(bookId, { lastOpenedAt: Date.now() }),
        locator: positions.get(b.id) ?? null,
        txtPrefs: b.format === 'txt' ? (prefs.get(b.id) ?? defaultPrefs()) : null,
        epubMetrics:
          b.format === 'epub'
            ? (metrics.get(b.id) ?? { fileHash: b.id + b.id, sectionChars: [], tocFragmentOffsets: {} })
            : null,
        statsSeed: { activeMs: 600_000, chars: 9_000, charsPerMin: 900 },
      };
    },
    position_get: ({ bookId }) => positions.get(String(bookId)) ?? null,
    position_save: ({ bookId, locator }) => {
      const at = locator as Locator;
      const finishedAt = finishedAfter(book(bookId), positions.get(String(bookId)), at);
      positions.set(String(bookId), at);
      updateBook(bookId, { progress: at.progress, finishedAt });
      return null;
    },
    book_set_finished: ({ bookId, finished, finishedAt }) => {
      if (finishedAt !== undefined && !(finished && Number.isSafeInteger(finishedAt)))
        fail('INVALID_ARGUMENT', 'Expected a time, with finished', { field: 'finishedAt' });
      const at = (finishedAt as number | undefined) ?? Date.now();
      return updateBook(bookId, { finishedAt: finished ? (book(bookId).finishedAt ?? at) : null });
    },
    txt_prepare: ({ bookId }) => prepareTxt(String(bookId)),
    txt_preview_split: async ({ bookId, chapterRegex, headingMaxChars }) => {
      try {
        const { sections } = await splitTxt(String(bookId), String(chapterRegex), Number(headingMaxChars));
        return { count: sections.length, first20: sections.slice(0, 20).map((s) => s.title) };
      } catch (e) {
        if (e instanceof SyntaxError) fail('TXT_REGEX_INVALID', e.message, { message: e.message, position: null });
        throw e;
      }
    },
    txt_prefs_set: ({ bookId, patch }) => {
      const p = patch as Partial<TxtBookPrefs>;
      const next = { ...(prefs.get(String(bookId)) ?? defaultPrefs()), ...p };
      next.encoding ??= 'auto';
      prefs.set(String(bookId), next);
      return next;
    },
    chapters_read_get: ({ bookId }) => ({ chapterKeys: readChapters.get(String(bookId)) ?? [] }),
    chapter_mark_read: ({ bookId, chapterKey }) => {
      const list = readChapters.get(String(bookId)) ?? [];
      if (!list.includes(String(chapterKey))) list.push(String(chapterKey));
      readChapters.set(String(bookId), list);
      return { chapterKeys: list };
    },
    bookmarks_list: ({ bookId }) =>
      bookmarks.filter((b) => b.bookId === bookId).sort((a, b) => a.progress - b.progress),
    bookmark_add: (args) => {
      const locator = args.locator as Locator;
      const added = {
        ...(args as unknown as Bookmark), id: String(bookmarkId++), progress: locator.progress, createdAt: Date.now(),
      };
      bookmarks.push(added);
      return added;
    },
    bookmark_remove: ({ bookmarkId: id }) => {
      if (!bookmarks.some((b) => b.id === id)) fail('BOOKMARK_NOT_FOUND', 'No such bookmark', { bookmarkId: id });
      bookmarks = bookmarks.filter((b) => b.id !== id);
      return null;
    },
    ...annotations.commands,
    text_export: ({ suggestedName, text }) => {
      if (flags.has('exportfail')) fail('IO_ERROR', 'Disk full', { path: 'D:\\', op: 'write', osCode: 112 });
      if (flags.has('exportcancel')) return null;
      exports.push({ name: String(suggestedName), text: String(text) });
      return `C:\\Users\\Dev\\Documents\\${String(suggestedName)}`;
    },
    boss_get_status: boss,
    boss_set_shortcut: ({ shortcut }) => {
      settings.bossKey = { ...settings.bossKey, shortcut: String(shortcut) };
      emit('settings://changed', { settings, cause: 'bossKey' });
      return boss();
    },
    boss_set_enabled: ({ enabled }) => {
      settings.bossKey = { ...settings.bossKey, enabled: !!enabled };
      emit('settings://changed', { settings, cause: 'bossKey' });
      return boss();
    },
    library_set_folder: ({ path, moveFiles }) => {
      settings.library.folder = path as string | null;
      emit('settings://changed', { settings, cause: 'libraryFolder' });
      return { libraryDir: settings.library.folder ?? LIB, moved: moveFiles ? books.length : 0, failed: [] };
    },
    stats_session_save: () => null,
    stats_query: ({ fromDay, toDay }) => {
      const days = [];
      for (let t = new Date(`${String(fromDay)}T12:00`).getTime(); localDay(t) <= String(toDay); t += DAY) {
        const seed = Math.floor(t / DAY) % 7;
        const old = now - t > 150 * DAY; // reading began five months ago
        const activeMs = flags.has('empty') || seed === 3 || old ? 0 : (seed + 1) * 9 * 60_000;
        days.push({ day: localDay(t), activeMs, chars: Math.round((activeMs / 60_000) * 900) });
      }
      const read = books.filter((b) => b.progress > 0).slice(0, 12);
      return {
        days,
        books: read.map((b, i) => ({
          bookId: b.id, title: b.title, activeMs: (i + 1) * 47 * 60_000, chars: (i + 1) * 42_000,
          progress: b.progress, lastReadAt: b.lastOpenedAt, finished: b.finishedAt !== null,
          charsPerMin: (/^(zh|ja|ko)/.test(b.language ?? '') ? 430 : 1300) + i * 17,
          charsLeft: charsLeft(b),
        })),
        totals: {
          activeMs: days.reduce((a, d) => a + d.activeMs, 0),
          chars: days.reduce((a, d) => a + d.chars, 0),
        },
      };
    },
    book_set_total_chars: ({ bookId, totalChars }) => (updateBook(bookId, { totalChars: Number(totalChars) }), null),
    book_set_section_chars: ({ bookId, metrics: m }) => (metrics.set(String(bookId), m as EpubSectionChars), null),
  };

  mockWindows('main'); // getCurrentWebview (file drops) reads the window metadata
  mockConvertFileSrc('windows');
  mockIPC(async (command, args) => {
    if (!command.startsWith('plugin:')) calls.push({ command, args: structuredClone(args ?? {}) });
    if (flags.has('slow') && !command.startsWith('plugin:')) await new Promise((r) => setTimeout(r, 300));
    const run = commands[command] ?? fail('NOT_IMPLEMENTED', `No dev handler for ${command}`);
    const sent = command.startsWith('plugin:') ? ((args ?? {}) as Record<string, unknown>) : overTheWire(args);
    return structuredClone(await run(sent)) ?? null;
  });
  internals().convertFileSrc = (path) => files.get(path) ?? path;
  Object.assign(window, {
    __folioDev: { emit: raw, calls, setWindow, state: () => ({ settings, books, bookmarks, annotations: annotations.rows(), exports, positions, win }) },
  });
}

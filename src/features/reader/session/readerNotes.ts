/**
 * Highlights and notes in the open book: which there are, where they are in the text as it is now,
 * the marks on the page, and what is selected or was clicked. It never moves the reader.
 *
 * A highlight is drawn only where its own words are (engine/annotations/anchor.ts). The file of an
 * EPUB never changes, so there each section is checked when it is on the page. A TXT can be divided
 * or decoded anew at any time: every place is checked as soon as the text is there, a passage that
 * went elsewhere is looked for in the whole book, and one that is not found keeps its old anchor, so
 * that it is back when the text is.
 */
import type {
  Annotation,
  AnnotationAddArgs,
  AnnotationAnchor,
  AnnotationColor,
  Locator,
} from '@contract/types';
import { toast } from 'sonner';
import {
  findPlaces,
  holds,
  quoteAt,
  readText,
  wanted,
  type Found,
  type ReadText,
} from '../../../engine/annotations/anchor';
import type { NoteMarks } from '../../../engine/annotations/colors';
import {
  clearNotes,
  onTop,
  paintNotes,
  POINTED,
  type NoteSpan,
} from '../../../engine/annotations/paint';
import type { BookSource } from '../../../engine/book/BookSource';
import { readSection } from '../../../engine/book/readSection';
import type { LoadEvent } from '../../../engine/renderers/Renderer';
import {
  buildSectionText,
  offsetOfBoundary,
  sectionString,
  type SectionText,
} from '../../../engine/renderers/flow/sectionText';
import { spanRange, type TextPoint } from '../../../engine/search';
import { QUOTE_MAX } from '../../../ipc/annotationLimits';
import type { Box } from '../../notes/beside';
import { noteEditor } from '../../notes/noteEditor';
import { failed, inOrder, noteStore, removeWithUndo } from '../../notes/noteStore';
import { NO_FILTER, type NoteFilter } from '../../notes/noteText';
import { watchSelection } from '../../notes/selectionWatch';
import { textLocator } from '../../passages/reference';
import { placeOf, type Place } from '../../reader-parts/place';

export interface ReaderNotesHooks {
  /** The colours of the marks, and of the text on them, in the reading theme. */
  look(): { marks: NoteMarks; ink: string };
  /** Chapter and progress of a place; `sure` once the book has been measured. */
  describe(at: TextPoint): { chapter: string | null; progress: number; sure: boolean };
  /** The CFI of the start of a passage in an EPUB. */
  cfi(sectionIndex: number, range: Range): string | null;
  /** Whether a place can be read on the page shown. */
  shows(at: Locator): boolean;
}

/** The small bar at a passage: at selected text, or at a highlight that was clicked. */
export interface Strip {
  /** Another number each time it appears. */
  stamp: number;
  /** null: selected text. */
  id: string | null;
  /** The document of the passage: selected text keeps the focus in it. */
  doc: Document;
  /** The lines of the passage that are on screen, in the app window. */
  lines: readonly Box[];
  /** It goes when this moves. */
  place: Place;
}
export interface NotesState {
  status: 'loading' | 'ready' | 'error';
  /** In the order of the text. */
  rows: readonly Annotation[];
  /** Those whose words are not in the text as it is now, or not in one certain place. */
  lost: ReadonlySet<string>;
  strip: Strip | null;
  /** Another number each time the text was laid out in another way (scroll, pages, a new TXT). */
  layout: number;
  /** The Notes tab: what it shows, and the row that was opened last. They outlive the sidebar. */
  filter: NoteFilter;
  opened: string | null;
}

/** A piece of text on the page: the thing that is highlighted, noted, copied. */
export interface Marked {
  doc: Document;
  iframe: HTMLIFrameElement;
  sectionIndex: number;
  startChar: number;
  endChar: number;
  range: Range;
}

interface Mounted {
  doc: Document;
  iframe: HTMLIFrameElement;
  text: SectionText;
  /** The same without what is not read; made when there is something to check. */
  read: ReadText | null;
  /** Whether the words of a highlight are at its anchor in this document. */
  held: Map<string, { anchor: AnnotationAnchor; ok: boolean }>;
  spans: NoteSpan[];
  painted: string;
}

/** The highlight that is still being written about has no id of its own yet. */
const NEW_ID = String(Number.MAX_SAFE_INTEGER);
/** A first look at every place of a TXT waits until the page is there. */
const CHECK_DELAY_MS = 600;
const SELECT_FIRST = 'notes-select';

export class ReaderNotes {
  readonly #bookId: string;
  readonly #surface: Element;
  readonly #hooks: ReaderNotesHooks;
  #state: NotesState = {
    status: 'loading',
    rows: [],
    lost: new Set(),
    strip: null,
    layout: 0,
    filter: NO_FILTER,
    opened: null,
  };
  readonly #listeners = new Set<() => void>();
  readonly #stops: (() => void)[];
  readonly #docs = new Map<number, Mounted>();
  #source: BookSource | null = null;
  /** The text is on the page, and the pages of the source are the ones shown. */
  #mounted = false;
  #abort: AbortController | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #disposed = false;
  #stamp = 0;
  /** The last selection was let go over the text of the next section. */
  #crossed: Document | null = null;
  /** The highlight whose bar was open when the button went down: a click on it closes the bar. */
  #pressed: string | null = null;
  /** Made or changed last: Ctrl+Shift+N writes on it while it is on the page. */
  #recent: string | null = null;

  constructor(bookId: string, surface: Element, hooks: ReaderNotesHooks) {
    this.#bookId = bookId;
    this.#surface = surface;
    this.#hooks = hooks;
    this.#stops = [
      noteStore.subscribe((change) => {
        if (change.row.bookId !== bookId) return;
        const { row } = change;
        const was = change.kind === 'put' ? change.was : undefined;
        const rows = this.#state.rows.filter((r) => r.id !== row.id);
        const isNew = rows.length === this.#state.rows.length;
        const lost = new Set(this.#state.lost);
        if (change.kind === 'put') {
          rows.push(row);
          rows.sort(inOrder);
          if (was !== undefined && this.#wasLost.delete(was)) lost.add(row.id);
          // Written while a TXT got new pages: its place is one on the old ones.
          else if (isNew && this.#source?.format === 'txt') this.#checkLater(CHECK_DELAY_MS);
        } else if (lost.delete(row.id)) this.#wasLost.add(row.id);
        this.#set({
          rows,
          lost,
          ...(change.kind === 'gone' && this.#state.strip?.id === row.id ? { strip: null } : {}),
        });
        this.paint();
      }),
      noteEditor.subscribe(() => this.paint()),
    ];
    const press = () => this.#pressAnywhere();
    surface.addEventListener('pointerdown', press, true);
    this.#stops.push(() => surface.removeEventListener('pointerdown', press, true));
  }
  readonly #wasLost = new Set<string>();

  getState = (): NotesState => this.#state;
  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => void this.#listeners.delete(fn);
  };
  #set(patch: Partial<NotesState>): void {
    if (this.#disposed) return;
    this.#state = { ...this.#state, ...patch };
    this.#listeners.forEach((fn) => fn());
  }

  // ───────────── the book ─────────────

  load = async (): Promise<void> => {
    this.#set({ status: 'loading' });
    try {
      const { annotations } = await noteStore.list(this.#bookId);
      this.#set({ status: 'ready', rows: [...annotations].sort(inOrder) });
      this.paint();
      if (this.#mounted) this.#checkAll();
    } catch (error) {
      console.warn('[notes] list', error);
      this.#set({ status: 'error' });
    }
  };

  /** Another text: what is known about places in the old one says nothing about it. */
  useSource(source: BookSource): void {
    this.unmounted();
    this.#source = source;
  }
  /** The page goes: the bar with it. A note that is being written stays. */
  unmounted(): void {
    this.#mounted = false;
    this.#abort?.abort();
    clearTimeout(this.#timer);
    this.#docs.clear();
    this.closeStrip();
  }
  /** The text is on the page. */
  mounted(): void {
    this.#mounted = true;
    this.#set({ layout: this.#state.layout + 1 });
    this.#checkAll();
  }

  dispose(): void {
    this.#stops.forEach((stop) => stop());
    this.unmounted();
    this.#disposed = true;
    this.#listeners.clear();
  }

  /** Every renderer 'load' event: marks and listeners belong to the document. */
  loaded({ index, doc }: LoadEvent): void {
    const iframe = doc.defaultView?.frameElement as HTMLIFrameElement | null | undefined;
    if (!iframe) return;
    const entry: Mounted = {
      doc,
      iframe,
      text: buildSectionText(doc),
      read: null,
      held: new Map(),
      spans: [],
      painted: '',
    };
    this.#docs.set(index, entry);
    watchSelection(doc, iframe, {
      onGone: () => this.#pressAnywhere(),
      onSettled: (crossed) => {
        this.#crossed = crossed ? doc : null;
        const marked = this.#selected();
        if (marked?.doc === doc) this.#show(null, marked);
      },
    });
    let frame = 0;
    doc.addEventListener('pointermove', (e) => {
      if (frame || (!entry.spans.length && !doc.documentElement.hasAttribute(POINTED))) return;
      const { clientX, clientY, buttons } = e;
      frame = requestAnimationFrame(() => {
        frame = 0;
        doc.documentElement.toggleAttribute(
          POINTED,
          buttons === 0 && this.#hit(entry, clientX, clientY) !== null,
        );
      });
    });
    this.#paintIn(index, entry);
  }

  // ───────────── where they are ─────────────

  /** The words of a highlight are where its anchor says, in this document. */
  #holds(
    entry: Mounted,
    row: Pick<Annotation, 'id' | 'anchor' | 'quote' | 'prefix' | 'suffix'>,
  ): boolean {
    const known = entry.held.get(row.id);
    if (known?.anchor === row.anchor) return known.ok;
    entry.read ??= readText(entry.doc, entry.text);
    const ok = holds(entry.read, row.anchor, wanted(row));
    entry.held.set(row.id, { anchor: row.anchor, ok });
    return ok;
  }

  #checkAll(): void {
    if (this.#source?.format === 'txt') this.#checkLater(CHECK_DELAY_MS);
    else this.refresh();
  }
  #checkLater(ms: number): void {
    if (!this.#mounted || this.#disposed) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.#check(), ms);
  }

  /** Looks at every place, and looks for the passages that are not at theirs. */
  async #check(): Promise<void> {
    const source = this.#source;
    if (!source || !this.#state.rows.length) return this.#set({ lost: new Set() });
    this.#abort?.abort();
    const { signal } = (this.#abort = new AbortController());
    const rows = this.#state.rows;
    const sections = new Map<number, Annotation[]>();
    for (const row of rows) {
      const at = row.anchor.sectionIndex;
      sections.set(at, [...(sections.get(at) ?? []), row]);
    }
    const away: Annotation[] = [];
    /** Nothing is said about a passage whose section cannot be read. */
    const unknown = new Set<string>();
    for (const [index, own] of sections) {
      let read: ReadText | null = null;
      if (index < source.sections.length)
        try {
          read = readText(await readSection(source, index));
        } catch (error) {
          console.warn(`[notes] section ${index}`, error);
          own.forEach((row) => unknown.add(row.id));
          continue;
        }
      if (signal.aborted) return;
      for (const row of own) if (!read || !holds(read, row.anchor, wanted(row))) away.push(row);
      await new Promise((r) => setTimeout(r)); // reading comes first
      if (signal.aborted) return;
    }
    const { found, complete } = away.length
      ? await findPlaces(source, away.map(wanted), signal)
      : { found: [] as (Found | null)[], complete: true };
    if (signal.aborted) return;
    const lost = new Set(complete ? [] : [...this.#state.lost].filter((id) => unknown.has(id)));
    away.forEach((row, i) => {
      const to = found[i];
      if (!to) return void lost.add(row.id);
      const { chapter, progress } = this.#hooks.describe({
        sectionIndex: to.sectionIndex,
        charOffset: to.startChar,
      });
      this.#move(row, { ...to, cfi: null, progress, chapterTitle: chapter });
    });
    this.#set({ lost });
    this.refresh();
  }

  /** Stores a place that was found, unless the highlight was changed or removed meanwhile. */
  #move({ id, anchor: from }: Annotation, anchor: AnnotationAnchor): void {
    if (this.#state.rows.find((r) => r.id === id)?.anchor !== from) return;
    void noteStore.update(id, { anchor }).catch((error) => console.warn('[notes] place', error));
  }

  /**
   * Chapter and progress as the book has them now: a TXT was divided anew, or an EPUB was measured
   * after a highlight had been made. The list of all books shows what is stored.
   */
  refresh(): void {
    if (!this.#mounted || this.#state.status !== 'ready') return;
    for (const row of this.#state.rows) {
      const { anchor } = row;
      if (this.#state.lost.has(row.id)) continue;
      const { chapter, progress, sure } = this.#hooks.describe({
        sectionIndex: anchor.sectionIndex,
        charOffset: anchor.startChar,
      });
      if (!sure) return;
      if (chapter === anchor.chapterTitle && Math.abs(progress - anchor.progress) < 0.0005)
        continue;
      this.#move(row, { ...anchor, chapterTitle: chapter, progress });
    }
  }

  /** Where to go for a highlight; null when that is not known. */
  locatorOf(id: string): Locator | null {
    const row = this.#state.rows.find((r) => r.id === id);
    if (!row || this.#state.lost.has(id)) return null;
    const { sectionIndex, startChar, progress } = row.anchor;
    return textLocator({ sectionIndex, charOffset: startChar }, progress);
  }
  /** Once the places have been looked at: a TXT may just have been divided anew. */
  async whenPlaced(id: string): Promise<Locator | null> {
    if (this.#source?.format === 'txt') {
      clearTimeout(this.#timer);
      await this.#check();
    }
    await noteStore.settled();
    return this.locatorOf(id);
  }

  // ───────────── the marks ─────────────

  /** What is drawn: every highlight, and the one a note is just being written for. */
  #shown(): readonly (Pick<
    Annotation,
    'id' | 'anchor' | 'quote' | 'prefix' | 'suffix' | 'color'
  > & { noted: boolean })[] {
    const draft = noteEditor.get();
    const rows = this.#state.rows.map((row) => ({
      ...row,
      color: draft?.row?.id === row.id ? draft.color : row.color,
      noted: row.note !== null,
    }));
    const add = draft?.bookId === this.#bookId ? draft.add : null;
    return add ? [...rows, { ...add, id: NEW_ID, color: draft!.color, noted: true }] : rows;
  }

  /** Brings the marks up to date in every mounted section (also after a change of the theme). */
  paint = (): void => {
    if (this.#disposed) return;
    for (const [index, entry] of this.#docs) {
      if (entry.doc.defaultView) this.#paintIn(index, entry);
      else this.#docs.delete(index);
    }
  };
  #paintIn(index: number, entry: Mounted): void {
    const { marks, ink } = this.#hooks.look();
    let astray = false;
    entry.spans = this.#shown()
      .filter((row) => {
        if (row.anchor.sectionIndex !== index) return false;
        const ok = this.#holds(entry, row);
        if (!ok && row.id !== NEW_ID && !this.#state.lost.has(row.id)) astray = true;
        return ok;
      })
      .map(({ id, anchor, color, noted }) => ({
        id,
        startChar: anchor.startChar,
        endChar: anchor.endChar,
        color,
        noted,
      }));
    if (astray) this.#checkLater(CHECK_DELAY_MS);
    const painted = entry.spans.length ? JSON.stringify([entry.spans, ink, marks]) : '';
    if (painted === entry.painted) return;
    entry.painted = painted;
    if (painted) paintNotes(entry.doc, entry.text, entry.spans, marks, ink);
    else {
      clearNotes(entry.doc);
      entry.doc.documentElement.removeAttribute(POINTED);
    }
  }

  /** The highlight one sees at a point of a section document. */
  #hit(entry: Mounted, x: number, y: number): NoteSpan | null {
    const under = entry.spans.filter((span) => {
      const range = spanRange(entry.doc, entry.text, {
        charOffset: span.startChar,
        length: span.endChar - span.startChar,
      });
      const box = range?.getBoundingClientRect();
      if (!range || !box || y < box.top || y > box.bottom) return false;
      return Array.from(range.getClientRects()).some(
        (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom,
      );
    });
    return under.sort(onTop)[0] ?? null;
  }
  /** The highlight at a point of the app window, in one of the sections. */
  hitAt(sectionIndex: number, x: number, y: number): Annotation | null {
    const entry = this.#docs.get(sectionIndex);
    if (!entry?.doc.defaultView) return null;
    const frame = entry.iframe.getBoundingClientRect();
    const hit = this.#hit(entry, x - frame.left, y - frame.top);
    return (hit && this.#state.rows.find((r) => r.id === hit.id)) ?? null;
  }

  // ───────────── the bar ─────────────

  /** A plain click in the text, in coordinates of its document. True when it was on a highlight. */
  clicked(sectionIndex: number, x: number, y: number): boolean {
    const entry = this.#docs.get(sectionIndex);
    const pressed = this.#pressed;
    this.#pressed = null;
    if (!entry || !(entry.doc.getSelection()?.isCollapsed ?? true)) return false;
    const hit = this.#hit(entry, x, y);
    if (!hit || hit.id === NEW_ID) return false;
    const marked = this.#markedAt(sectionIndex, entry, hit.startChar, hit.endChar);
    if (marked && hit.id !== pressed) this.#show(hit.id, marked);
    return true;
  }
  #pressAnywhere(): void {
    this.#pressed = this.#state.strip?.id ?? null;
    this.closeStrip();
  }
  closeStrip = (): void => {
    if (this.#state.strip) this.#set({ strip: null });
  };
  #show(id: string | null, marked: Marked): void {
    const lines = this.#linesOf(marked);
    if (!lines.length) return;
    const node = marked.range.startContainer;
    this.#set({
      strip: {
        stamp: ++this.#stamp,
        id,
        doc: marked.doc,
        lines,
        place: placeOf(node.parentElement ?? marked.doc.documentElement, marked.iframe),
      },
    });
  }
  /** The lines of a passage that are on screen. */
  #linesOf({ range, iframe }: Marked): Box[] {
    const frame = iframe.getBoundingClientRect();
    const page = this.#surface.getBoundingClientRect();
    return Array.from(range.getClientRects?.() ?? []) // not in jsdom
      .map((r) => ({
        left: Math.max(page.left, frame.left + r.left),
        top: Math.max(page.top, frame.top + r.top),
        right: Math.min(page.right, frame.left + r.right),
        bottom: Math.min(page.bottom, frame.top + r.bottom),
      }))
      .filter((b) => b.right - b.left > 1 && b.bottom - b.top > 1);
  }
  #markedAt(
    sectionIndex: number,
    { doc, iframe, text }: Mounted,
    startChar: number,
    endChar: number,
  ): Marked | null {
    const range = spanRange(doc, text, { charOffset: startChar, length: endChar - startChar });
    return range && { doc, iframe, sectionIndex, startChar, endChar, range };
  }

  /** The selected text, without the white space around it. */
  #selected(): Marked | null {
    for (const [index, entry] of this.#docs) {
      const s = entry.doc.defaultView && entry.doc.getSelection();
      if (!s || s.isCollapsed || !s.rangeCount) continue;
      const range = s.getRangeAt(0);
      const raw = sectionString(entry.text);
      let start = offsetOfBoundary(entry.text, range.startContainer, range.startOffset);
      let end = offsetOfBoundary(entry.text, range.endContainer, range.endOffset);
      while (start < end && /\s/.test(raw[start]!)) start++;
      while (end > start && /\s/.test(raw[end - 1]!)) end--;
      if (start < end) return this.#markedAt(index, entry, start, end);
    }
    return null;
  }
  /** What the open bar is about. */
  current(): Marked | null {
    const id = this.#state.strip?.id;
    if (!id) return this.#selected();
    for (const [index, entry] of this.#docs) {
      const span = entry.spans.find((s) => s.id === id);
      if (span) return this.#markedAt(index, entry, span.startChar, span.endChar);
    }
    return null;
  }

  // ───────────── what the reader does ─────────────

  /** What a highlight of the selected text is made of, or a word on why there cannot be one. */
  #wantedHere(
    color: AnnotationColor,
  ): { marked: Marked; same: Annotation | null; add: AnnotationAddArgs } | string {
    const marked = this.#selected();
    if (!marked) return 'Select some text first.';
    if (this.#crossed === marked.doc)
      return 'A highlight has to stay inside one chapter. Select up to its end, or from the start of the next one.';
    const { doc, sectionIndex, startChar, endChar } = marked;
    const words = quoteAt(doc, this.#docs.get(sectionIndex)!.text, startChar, endChar);
    if (!words) return 'There is no text in this selection.';
    if (words.quote.length > QUOTE_MAX)
      return `This is too long for one highlight. Select up to ${QUOTE_MAX.toLocaleString()} characters.`;
    const start = marked.range.cloneRange();
    start.collapse(true);
    const { chapter, progress } = this.#hooks.describe({ sectionIndex, charOffset: startChar });
    return {
      marked,
      same:
        this.#state.rows.find(
          ({ anchor: a }) =>
            a.sectionIndex === sectionIndex && a.startChar === startChar && a.endChar === endChar,
        ) ?? null,
      add: {
        bookId: this.#bookId,
        anchor: {
          sectionIndex,
          startChar,
          endChar,
          cfi: this.#hooks.cfi(sectionIndex, start),
          progress,
          chapterTitle: chapter,
        },
        ...words,
        color,
        note: null,
      },
    };
  }

  /** Colours the selected text, or the highlight the bar is open for. The selection stays if it fails. */
  highlight = async (color: AnnotationColor = noteStore.color()): Promise<void> => {
    const id = this.#state.strip?.id;
    if (id) return this.recolor(id, color);
    const here = this.#wantedHere(color);
    if (typeof here === 'string') return void toast(here, { id: SELECT_FIRST });
    try {
      const row = here.same
        ? await noteStore.update(here.same.id, { color })
        : await noteStore.add(here.add);
      this.#recent = row.id;
      here.marked.doc.getSelection()?.removeAllRanges();
      this.closeStrip();
    } catch (error) {
      failed(
        'The highlight could not be saved. The text is still selected: try again.',
        'note-write',
      )(error);
    }
  };
  recolor = async (id: string, color: AnnotationColor): Promise<void> => {
    if (this.#state.rows.find((r) => r.id === id)?.color === color) return;
    await noteStore
      .update(id, { color })
      .catch(failed('The colour could not be changed.', 'note-write'));
  };

  /** Opens the note of the highlight in question, or of the selected text; the highlight comes with it. */
  write = async (): Promise<void> => {
    const id = this.#state.strip?.id;
    const lines = this.#state.strip?.lines ?? [];
    if (id) return this.edit(id, lines);
    if (!this.#selected() && this.#recent) {
      const at = this.locatorOf(this.#recent);
      if (at && this.#hooks.shows(at)) return this.edit(this.#recent);
    }
    const here = this.#wantedHere(noteStore.color());
    if (typeof here === 'string') return void toast(here, { id: SELECT_FIRST });
    const near = this.#linesOf(here.marked);
    if (here.same) await noteEditor.open({ row: here.same }, near);
    else await noteEditor.open({ add: here.add }, near);
    here.marked.doc.getSelection()?.removeAllRanges();
    this.closeStrip();
  };
  edit = async (id: string, near?: readonly Box[]): Promise<void> => {
    const row = this.#state.rows.find((r) => r.id === id);
    if (!row) return;
    this.#recent = id;
    await noteEditor.open({ row }, near ?? this.#linesOnPage(id));
    this.closeStrip();
  };
  /** Where the passage of the note that is being written is now; nothing when it is not on the page. */
  draftLines = (): Box[] => {
    const draft = noteEditor.get();
    return draft ? this.#linesOnPage(draft.row?.id ?? NEW_ID) : [];
  };
  #linesOnPage(id: string): Box[] {
    for (const [index, entry] of this.#docs) {
      const span = entry.doc.defaultView && entry.spans.find((s) => s.id === id);
      const marked = span && this.#markedAt(index, entry, span.startChar, span.endChar);
      if (marked) return this.#linesOf(marked);
    }
    return [];
  }
  remove = async (id: string): Promise<void> => {
    const row = this.#state.rows.find((r) => r.id === id);
    if (row) await removeWithUndo(row);
  };

  setFilter = (filter: NoteFilter): void => this.#set({ filter });
  setOpened = (opened: string | null): void => this.#set({ opened });
}

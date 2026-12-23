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
  contextOf,
  findPlaces,
  holds,
  readText,
  thePlace,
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
import {
  canBe,
  divisionOf,
  inTxt,
  rememberedPlace,
  type PageSize,
} from '../../../engine/book/txtPlaces';
import { isEditing } from '../../../engine/input/keyRouter';
import type { LoadEvent } from '../../../engine/renderers/Renderer';
import {
  buildSectionText,
  offsetOfBoundary,
  sectionString,
  type SectionText,
} from '../../../engine/renderers/flow/sectionText';
import type { SurfacePress } from '../../../engine/input/pressArbiter';
import { spanRange, type TextPoint, type TextSpan } from '../../../engine/search';
import { NOTE_MAX, QUOTE_MAX } from '../../../ipc/annotationLimits';
import { pageBox, type Box } from '../../notes/beside';
import { noteEditor } from '../../notes/noteEditor';
import {
  failed,
  inOrder,
  noteStore,
  removeWithUndo,
  samePlace,
  tellJoined,
  type NoteChange,
} from '../../notes/noteStore';
import { NO_FILTER, type NoteFilter } from '../../notes/noteText';
import { selectWithKeys } from '../../notes/selectKeys';
import { watchSelection } from '../../notes/selectionWatch';
import { readPassage } from '../../passages/passage';
import { textLocator } from '../../passages/reference';
import { placeOf, type Place } from '../../reader-parts/place';

export interface ReaderNotesHooks {
  /** The marks in the reading theme's colours. */
  colors(): NoteMarks;
  /** Chapter and progress of a place; `sure` once the book has been measured. */
  describe(at: TextPoint): { chapter: string | null; progress: number; sure: boolean };
  /** The CFI of the start of a passage in an EPUB. */
  cfi(sectionIndex: number, range: Range): string | null;
  /** Whether a place can be read on the page shown. */
  shows(at: Locator): boolean;
  /** The first character on the page. */
  start(): TextPoint | null;
  /** The match of a search that is marked on the page shown. */
  match(): (TextSpan & { sectionIndex: number }) | null;
  /** The reader gave these keys a job of their own. */
  taken(chord: string): boolean;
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
  /** Where the highlight was clicked. */
  at: { x: number; y: number } | null;
  /** It goes when this moves. */
  place: Place;
}
export interface NotesState {
  status: 'loading' | 'ready' | 'error';
  /** In the order of the text. */
  rows: readonly Annotation[];
  /** Those whose words are not in the text as it is now, or not in one certain place. */
  lost: ReadonlySet<string>;
  /** Of those, the ones whose words are there, but which place is theirs is not certain. */
  unsure: ReadonlySet<string>;
  /** Those that nothing can be said about yet: a part of the text could not be read. */
  unread: ReadonlySet<string>;
  strip: Strip | null;
  /** Another number each time the text was laid out in another way (scroll, pages, a new TXT, a new style). */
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

/** What a highlight is found by in the text. */
type Marking = Pick<Annotation, 'id' | 'anchor' | 'quote' | 'prefix' | 'suffix'>;
/** What is made of a piece of text: another highlight, or one that is there already. */
type Plan = { same: Annotation } | { add: AnnotationAddArgs; over: Annotation[] };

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
  /** The selection was let go over the text of the next section. */
  crossed(): boolean;
}

/** The highlight that is still being written about has no id of its own yet. */
const NEW_ID = String(Number.MAX_SAFE_INTEGER);
/** A first look at every place of a TXT waits until the page is there. */
const CHECK_DELAY_MS = 600;
/** Then again after so long, where a part of the text could not be read; three times longer each time. */
const RETRY_MS = 5000;
const RETRIES = 4;
/** A place in the book is another one from here on. */
const MOVED = 0.0005;
const SELECT_FIRST = 'notes-select';
const NOTHING: ReadonlySet<string> = new Set();

export class ReaderNotes {
  readonly #bookId: string;
  readonly #surface: HTMLElement;
  readonly #hooks: ReaderNotesHooks;
  #state: NotesState = {
    status: 'loading',
    rows: [],
    lost: NOTHING,
    unsure: NOTHING,
    unread: NOTHING,
    strip: null,
    layout: 0,
    filter: NO_FILTER,
    opened: null,
  };
  readonly #listeners = new Set<() => void>();
  readonly #stops: (() => void)[];
  readonly #docs = new Map<number, Mounted>();
  #source: BookSource | null = null;
  /** How a TXT is divided now (txtPlaces.ts). */
  #division: readonly number[] = [];
  /** The text is on the page, and the pages of the source are the ones shown. */
  #mounted = false;
  #abort: AbortController | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #disposed = false;
  #stamp = 0;
  /** Every place was looked at in the text as it is now. Until then those of a TXT are not trusted. */
  #placed = false;
  /** A look at the places is under way. */
  #looking = false;
  /** Who waits for the end of it. */
  #waiting: (() => void)[] = [];
  /** Sections that could not be read, and how often that was tried again. */
  #failed: ReadonlySet<number> = new Set();
  #tries = 0;
  /** The highlight that is just being made. The next one looks at what is there after it. */
  #making: Promise<unknown> = Promise.resolve();
  /** Made or changed last: Ctrl+Shift+N writes on it while it is on the page. */
  #recent: string | null = null;
  /** The note that was opened after that (NoteDraft.id): while it is there, it is the one meant. */
  #writing: number | null = null;

  constructor(bookId: string, surface: HTMLElement, hooks: ReaderNotesHooks) {
    this.#bookId = bookId;
    this.#surface = surface;
    this.#hooks = hooks;
    this.#stops = [
      noteStore.subscribe(this.#follow),
      noteEditor.subscribe(() => this.paint()),
    ];
    document.addEventListener('copy', this.#onCopy);
    this.#stops.push(() => document.removeEventListener('copy', this.#onCopy));
    this.#stops.push(
      selectWithKeys(surface, {
        sections: () =>
          [...this.#docs]
            .filter(([, { doc }]) => doc.defaultView)
            .map(([index, entry]) => ({ index, ...entry }))
            .sort((a, b) => a.index - b.index),
        start: hooks.start,
        taken: hooks.taken,
        onChange: this.closeStrip,
      }),
    );
  }
  readonly #wasLost = new Set<string>();

  /** The rows as they are after some writes: put in order and drawn once, however many these are. */
  #follow = (changes: readonly NoteChange[]): void => {
    const own = changes.filter((change) => change.row.bookId === this.#bookId);
    if (!own.length) return;
    const rows = new Map(this.#state.rows.map((row) => [row.id, row]));
    const lost = new Set(this.#state.lost);
    const unsure = new Set(this.#state.unsure);
    const unread = new Set(this.#state.unread);
    let { strip } = this.#state;
    for (const change of own) {
      const { row } = change;
      if (change.kind === 'put') {
        const { was } = change;
        const isNew = !rows.has(row.id);
        if (isNew && was === undefined) this.#touched(row.id); // also one made with its note
        rows.set(row.id, row);
        // While all are being looked at, this one is not among them.
        if (was !== undefined && this.#wasLost.delete(was) && !this.#looking) {
          lost.add(row.id);
          if (unsure.has(was)) unsure.add(row.id);
        }
        // Written while a TXT got new pages: its place is one on the old ones.
        else if (isNew && this.#source?.format === 'txt') this.#checkLater(CHECK_DELAY_MS);
      } else {
        rows.delete(row.id);
        unread.delete(row.id);
        if (lost.delete(row.id)) this.#wasLost.add(row.id);
        if (strip?.id === row.id) strip = null;
      }
    }
    this.#set({ rows: [...rows.values()].sort(inOrder), lost, unsure, unread, strip });
    this.paint();
  };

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
      this.#placed = false;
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
    this.#division = divisionOf(source);
    this.#placed = false;
    this.#failed = new Set();
    this.#tries = 0;
    this.#wasLost.clear();
  }
  /** The page goes: the bar with it. A note that is being written stays. */
  unmounted(): void {
    this.#mounted = false;
    this.#abort?.abort();
    this.#looking = false;
    clearTimeout(this.#timer);
    this.#docs.clear();
    this.closeStrip();
  }
  /** The text has other places on the page now, although nobody has read on: a note stays beside its passage. */
  laidOut(): void {
    this.#set({ layout: this.#state.layout + 1 });
  }
  /** The text is on the page. */
  mounted(): void {
    this.#mounted = true;
    this.laidOut();
    this.#checkAll();
  }

  dispose(): void {
    this.#stops.forEach((stop) => stop());
    this.unmounted();
    this.#disposed = true;
    this.#listeners.clear();
    this.#looked();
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
      crossed: watchSelection(doc, iframe, {
        onGone: this.closeStrip,
        onSettled: () => {
          const marked = this.#selected();
          if (marked?.doc === doc) this.#show(null, marked);
        },
      }),
    };
    this.#prune();
    this.#docs.set(index, entry);
    doc.addEventListener('copy', this.#onCopy);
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
    // What could not be read before can be read now.
    if (this.#failed.has(index)) this.#checkLater(CHECK_DELAY_MS);
  }

  // ───────────── where they are ─────────────

  /** The words of a highlight are where its anchor says, in this document. */
  #holds(entry: Mounted, row: Marking): boolean {
    const known = entry.held.get(row.id);
    if (known?.anchor === row.anchor) return known.ok;
    entry.read ??= readText(entry.doc, entry.text);
    const ok = holds(entry.read, row.anchor, wanted(row));
    entry.held.set(row.id, { anchor: row.anchor, ok });
    return ok;
  }

  /**
   * An anchor is the place in the file it was before. A chapter that is in a TXT twice has the same
   * words in both copies, and dividing the text anew can give one the number the other had, so close
   * to it that only an exact comparison tells.
   */
  #stayed({ anchor: { sectionIndex, startChar, progress } }: Marking): boolean {
    if (this.#source?.format !== 'txt') return true;
    const { at } = inTxt(this.#division, sectionIndex, startChar);
    return Math.abs(progress * this.#division.at(-1)! - at) < 0.5;
  }
  #isHere(entry: Mounted, row: Marking): boolean {
    if (!this.#holds(entry, row)) return false;
    if (this.#source?.format !== 'txt') return true;
    const { lost, unread } = this.#state;
    // Until all of them have been looked at, what is known of the others is from the text before. One
    // that has come since (Undo, a note that was open) can still have its place in that text.
    return this.#stayed(row) && !(this.#placed && (lost.has(row.id) || unread.has(row.id)));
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
    clearTimeout(this.#timer);
    this.#abort?.abort();
    const { signal } = (this.#abort = new AbortController());
    this.#looking = true;
    try {
      await this.#look(signal);
    } catch (error) {
      console.warn('[notes] places', error);
    }
    if (signal.aborted) return; // another one is on its way, or comes with the next page
    this.#looking = false;
    this.#looked();
  }
  #looked(): void {
    this.#waiting.splice(0).forEach((go) => go());
  }

  async #look(signal: AbortSignal): Promise<void> {
    await noteStore.settled(); // the rows as they are when everything that was asked for is written
    const source = this.#source;
    if (!source || signal.aborted) return;
    const sections = new Map<number, Annotation[]>();
    for (const row of this.#state.rows) {
      const at = row.anchor.sectionIndex;
      sections.set(at, [...(sections.get(at) ?? []), row]);
    }
    const away: Annotation[] = [];
    const lost = new Set<string>();
    const unsure = new Set<string>();
    /** Nothing is said about a passage as long as it could be in a section that cannot be read. */
    const unread = new Set<string>();
    const failing = new Set<number>();
    for (const [index, own] of sections) {
      let read: ReadText | null = null;
      if (index < source.sections.length)
        try {
          read = readText(await readSection(source, index));
        } catch (error) {
          if (signal.aborted) return; // the text itself is gone
          console.warn(`[notes] section ${index}`, error);
          failing.add(index);
          own.forEach((row) => unread.add(row.id));
          continue;
        }
      if (signal.aborted) return;
      for (const row of own)
        if (!read || !holds(read, row.anchor, wanted(row)) || !this.#stayed(row)) away.push(row);
      await new Promise((r) => setTimeout(r)); // reading comes first
      if (signal.aborted) return;
    }
    if (away.length) {
      const search = await findPlaces(source, away.map(wanted), signal);
      if (signal.aborted) return;
      search.unread.forEach((index) => failing.add(index));
      const moves = new Map<Annotation, AnnotationAnchor>();
      away.forEach((row, i) => {
        if (search.unread.length) return void unread.add(row.id);
        const to = thePlace(search.found[i]!, this.#canBe(row, search.pages));
        if (!to) {
          if (search.found[i]!.length) unsure.add(row.id);
          return void lost.add(row.id);
        }
        const { chapter, progress } = this.#hooks.describe({
          sectionIndex: to.sectionIndex,
          charOffset: to.startChar,
        });
        moves.set(row, { ...to, cfi: null, progress, chapterTitle: chapter });
      });
      // Only then are the rows those of this text: until they are written, the old anchors stand there.
      (await this.#move(moves, signal)).forEach((id) => unread.add(id));
      if (signal.aborted) return;
    }
    this.#placed = true;
    this.#failed = failing;
    this.#wasLost.clear();
    this.#set({ lost, unsure, unread });
    this.refresh();
    this.paint();
    if (unread.size && this.#tries < RETRIES) this.#checkLater(RETRY_MS * 3 ** this.#tries++);
  }

  /** Whether a passage that was looked for can be at a place, by where it was in the file. */
  #canBe(
    { anchor }: Marking,
    pages: readonly PageSize[],
  ): (place: Found, relined: boolean) => boolean {
    const division = this.#division;
    const was =
      this.#source?.format === 'txt'
        ? rememberedPlace(division, anchor.progress, anchor.startChar)
        : null;
    if (!was) return () => true;
    return ({ sectionIndex, startChar }, relined) =>
      canBe(was, inTxt(division, sectionIndex, startChar), division, pages, relined);
  }

  /**
   * Stores the places that were found, but not that of a highlight that is at another one by the time
   * that is written, or removed. Returns those that could not be stored.
   */
  async #move(
    moves: ReadonlyMap<Annotation, AnnotationAnchor>,
    signal?: AbortSignal,
  ): Promise<ReadonlySet<string>> {
    if (!moves.size) return NOTHING;
    const from = new Map([...moves.keys()].map(({ id, anchor }) => [id, anchor]));
    return noteStore.moveAll(
      [...moves].map(([{ id }, anchor]) => ({ id, anchor })),
      (row) => !signal?.aborted && samePlace(row.anchor, from.get(row.id)!),
    );
  }

  /**
   * Chapter and progress as the book has them now: a TXT was divided anew, or an EPUB was measured
   * after a highlight had been made. The list of all books shows what is stored.
   */
  refresh(): void {
    if (!this.#mounted || this.#state.status !== 'ready' || !this.#trusted()) return;
    const moves = new Map<Annotation, AnnotationAnchor>();
    for (const row of this.#state.rows) {
      const { anchor } = row;
      if (this.#state.lost.has(row.id) || this.#state.unread.has(row.id)) continue;
      // It has come since the places were looked at, and has its own in the text before. The progress
      // is what tells where that was: written over, it is gone for good.
      if (!this.#stayed(row)) continue;
      const { chapter, progress, sure } = this.#hooks.describe({
        sectionIndex: anchor.sectionIndex,
        charOffset: anchor.startChar,
      });
      if (!sure) return;
      if (chapter === anchor.chapterTitle && Math.abs(progress - anchor.progress) < MOVED) continue;
      moves.set(row, { ...anchor, chapterTitle: chapter, progress });
    }
    void this.#move(moves);
  }
  /** The anchors are places in the text as it is now. */
  #trusted(): boolean {
    return this.#placed || this.#source?.format !== 'txt';
  }

  /** Where to go for a highlight; null when that is not known, or not yet (whenPlaced). */
  locatorOf(id: string): Locator | null {
    const row = this.#state.rows.find((r) => r.id === id);
    const { lost, unread } = this.#state;
    if (!row || !this.#trusted() || lost.has(id) || unread.has(id) || !this.#stayed(row))
      return null;
    const { sectionIndex, startChar, progress } = row.anchor;
    return textLocator({ sectionIndex, charOffset: startChar }, progress);
  }
  /** Once the places have been looked at: a TXT may just have been divided anew. */
  async whenPlaced(id: string): Promise<Locator | null> {
    await noteStore.settled(); // the list itself may still be on its way
    /** It came since the places were looked at: it was not among them. */
    const late = () => {
      const row = this.#state.rows.find((r) => r.id === id);
      return !!row && !this.#state.lost.has(id) && !this.#stayed(row);
    };
    const looked = () =>
      new Promise<void>((done) => {
        this.#waiting.push(done);
        if (this.#mounted && !this.#looking) void this.#check();
      });
    if (!this.#disposed && (!this.#trusted() || this.#state.unread.has(id) || late()))
      await looked();
    if (!this.#disposed && !this.#state.unread.has(id) && late()) await looked();
    return this.locatorOf(id);
  }

  // ───────────── the marks ─────────────

  /** What is drawn: every highlight, and the one a note is just being written for. */
  #shown(): readonly (Pick<
    Annotation,
    'id' | 'anchor' | 'quote' | 'prefix' | 'suffix' | 'color'
  > & { noted: boolean })[] {
    const draft = noteEditor.get();
    const over = new Set(draft?.over.map((row) => row.id));
    const kept = this.#state.rows.filter((row) => !over.has(row.id));
    const rows = kept.map((row) => ({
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
    this.#prune();
    for (const [index, entry] of this.#docs) this.#paintIn(index, entry);
  };
  /** Lets go of the sections that have left the page: a long book has hundreds of them. */
  #prune(): void {
    for (const [index, { doc }] of this.#docs) if (!doc.defaultView) this.#docs.delete(index);
  }
  #paintIn(index: number, entry: Mounted): void {
    const marks = this.#hooks.colors();
    let astray = false;
    entry.spans = this.#shown()
      .filter((row) => {
        if (row.anchor.sectionIndex !== index) return false;
        const ok = this.#isHere(entry, row);
        const { lost, unread } = this.#state;
        if (!ok && row.id !== NEW_ID && !lost.has(row.id) && !unread.has(row.id)) astray = true;
        return ok;
      })
      .map(({ id, anchor, color, noted }) => ({
        id,
        startChar: anchor.startChar,
        endChar: anchor.endChar,
        color,
        noted,
      }));
    if (astray && !this.#looking) this.#checkLater(CHECK_DELAY_MS);
    const painted = entry.spans.length ? JSON.stringify([entry.spans, marks]) : '';
    if (painted === entry.painted) return;
    entry.painted = painted;
    if (painted) paintNotes(entry.doc, entry.text, entry.spans, marks);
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
  /** The highlight that has exactly these words, where they are now. */
  markOf(sectionIndex: number, startChar: number, endChar: number): Annotation | null {
    const entry = this.#docs.get(sectionIndex);
    if (!entry) return null;
    const row = this.#state.rows.find(
      (r) =>
        r.anchor.sectionIndex === sectionIndex &&
        r.anchor.startChar === startChar &&
        r.anchor.endChar === endChar &&
        this.#isHere(entry, r),
    );
    return row ?? null;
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
    if (!entry || !(entry.doc.getSelection()?.isCollapsed ?? true)) return false;
    const hit = this.#hit(entry, x, y);
    if (!hit || hit.id === NEW_ID) return false;
    const marked = this.#markedAt(sectionIndex, entry, hit.startChar, hit.endChar);
    const frame = entry.iframe.getBoundingClientRect();
    if (marked) this.#show(hit.id, marked, { x: frame.left + x, y: frame.top + y });
    return true;
  }
  /**
   * A press on the text that does more than put the bar away: on another highlight, which gets the
   * bar, or one with Shift, which makes the selection longer.
   */
  passes = ({ x, y, shiftKey }: SurfacePress): boolean => {
    const { strip } = this.#state;
    if (!strip?.id) return shiftKey;
    const under = [...this.#docs.keys()].map((index) => this.hitAt(index, x, y)).find(Boolean);
    return !!under && under.id !== strip.id;
  };
  closeStrip = (): void => {
    if (this.#state.strip) this.#set({ strip: null });
  };
  /** Text that is selected on the page shown. */
  get hasSelection(): boolean {
    return this.#selected() !== null;
  }
  /** A selection and its bar are one thing: both go. The bar of a highlight stays. */
  deselect = (): void => {
    for (const { doc } of this.#docs.values())
      if (doc.defaultView) doc.getSelection()?.removeAllRanges();
    if (this.#state.strip?.id === null) this.closeStrip();
  };
  #show(id: string | null, marked: Marked, at: Strip['at'] = null): void {
    const lines = this.#linesOf(marked);
    if (!lines.length) return;
    const node = marked.range.startContainer;
    this.#set({
      strip: {
        stamp: ++this.#stamp,
        id,
        doc: marked.doc,
        lines,
        at,
        place: placeOf(node.parentElement ?? marked.doc.documentElement, marked.iframe),
      },
    });
  }
  /** The lines of a passage that are on screen. */
  #linesOf({ range, iframe }: Marked): Box[] {
    const frame = iframe.getBoundingClientRect();
    const page = pageBox(this.#surface, iframe);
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

  /**
   * The selected text, without the white space around it. It stays selected when the reader goes
   * elsewhere: out of sight it is not what they mean.
   */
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
      const marked = start < end ? this.#markedAt(index, entry, start, end) : null;
      if (marked && this.#linesOf(marked).length) return marked;
    }
    return null;
  }
  /**
   * The browser copies what is selected in the document that has the focus. After a menu or a panel
   * was closed that is the app's own, and the text the reader sees selected is in another.
   */
  #onCopy = (e: ClipboardEvent): void => {
    const target = e.target as HTMLInputElement;
    if (e.defaultPrevented || !e.clipboardData) return;
    if (!(target.ownerDocument.getSelection()?.isCollapsed ?? true)) return;
    if (isEditing(target) && target.selectionStart !== target.selectionEnd) return;
    const text = this.#selected()?.doc.getSelection()?.toString().trim();
    if (!text) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', text);
  };
  /** The match of a search on the page: marked, and as good as selected. */
  #match(): Marked | null {
    const hit = this.#hooks.match();
    const entry = hit && this.#docs.get(hit.sectionIndex);
    return entry?.doc.defaultView
      ? this.#markedAt(hit!.sectionIndex, entry, hit!.charOffset, hit!.charOffset + hit!.length)
      : null;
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

  /** The text that is meant: selected, or else found by a search. Or a word on why there is none. */
  #meant(): Marked | string {
    const marked = this.#selected() ?? this.#match();
    if (!marked) return 'Select some text first, with the mouse or with Shift and an arrow key.';
    if (this.#docs.get(marked.sectionIndex)!.crossed())
      return 'A highlight has to stay inside one chapter. Select up to its end, or from the start of the next one.';
    return marked;
  }

  /** What becomes of a piece of text, seen from the highlights that are there now. Or a word on why not. */
  #plan(meant: Marked, color: AnnotationColor): Plan | string {
    const { doc, sectionIndex } = meant;
    const entry = this.#docs.get(sectionIndex);
    if (entry?.doc !== doc) return 'This page is gone. Select the text again.';
    // One highlight comes in place of those that it runs over, over all of their text.
    let { startChar, endChar } = meant;
    let over: Annotation[] = [];
    for (let grown = true; grown;) {
      const all = this.#state.rows.filter(
        (row) =>
          row.anchor.sectionIndex === sectionIndex &&
          row.anchor.startChar < endChar &&
          row.anchor.endChar > startChar &&
          this.#isHere(entry, row),
      );
      grown = all.length > over.length;
      over = all;
      startChar = Math.min(startChar, ...over.map((r) => r.anchor.startChar));
      endChar = Math.max(endChar, ...over.map((r) => r.anchor.endChar));
    }
    const same = over.find((r) => r.anchor.startChar === startChar && r.anchor.endChar === endChar);
    if (same && over.length === 1) return { same };
    const marked = this.#markedAt(sectionIndex, entry, startChar, endChar);
    const words = marked && readPassage(doc, marked.range, sectionIndex);
    if (!words) return 'There is no text in this selection.';
    const quote = words.paragraphs.join('\n');
    const most = QUOTE_MAX.toLocaleString();
    if (quote.length > QUOTE_MAX)
      return over.length
        ? `Joined with the highlight it runs over, this is too long. A highlight can have up to ${most} characters.`
        : `This is too long for one highlight. Select up to ${most} characters.`;
    const notes = [...new Set(over.flatMap((r) => r.note ?? []))].join('\n\n');
    if (notes.length > NOTE_MAX) return 'The notes of these highlights are too long to be joined.';
    const start = marked!.range.cloneRange();
    start.collapse(true);
    const { chapter, progress } = this.#hooks.describe({ sectionIndex, charOffset: startChar });
    return {
      over,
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
        quote,
        ...contextOf(doc, entry.text, startChar, endChar),
        color,
        note: notes || null,
        ...(over.length ? { createdAt: Math.min(...over.map((r) => r.createdAt)) } : {}),
      },
    };
  }

  /** Colours the selected text, or the highlight the bar is open for. The selection stays if it fails. */
  highlight = async (color: AnnotationColor = noteStore.color()): Promise<void> => {
    const id = this.#state.strip?.id;
    if (id) return this.recolor(id, color);
    const meant = this.#meant();
    if (typeof meant === 'string') return void toast(meant, { id: SELECT_FIRST });
    const found = !this.#selected();
    const making = this.#making.then(() => this.#mark(meant, color, found));
    this.#making = making;
    return making;
  };
  /** `found`: by a search, not selected. */
  async #mark(meant: Marked, color: AnnotationColor, found: boolean): Promise<void> {
    let plan = this.#plan(meant, color);
    if (typeof plan === 'object' && 'over' in plan && this.#isWritten(plan)) {
      // The note goes with the highlights as they were; then they are joined.
      if (!(await noteEditor.free())) return;
      noteEditor.discard();
      plan = this.#plan(meant, color);
    }
    if (typeof plan === 'string') return void toast(plan, { id: SELECT_FIRST });
    try {
      if ('same' in plan) {
        this.#touched(plan.same.id);
        if (plan.same.color !== color) await noteStore.update(plan.same.id, { color });
      } else {
        const joined = plan.over.length
          ? await noteStore.join(plan.add, plan.over)
          : { row: await noteStore.add(plan.add), gone: [] };
        this.#touched(joined.row.id);
        tellJoined(joined);
      }
      // The mark of the search hides the colour.
      if (found) toast('Highlighted', { id: SELECT_FIRST, duration: 2000 });
      this.#done(meant);
    } catch (error) {
      failed(
        `The highlight could not be saved. ${
          found || this.#isSelected(meant)
            ? 'The text is still selected: try again.'
            : 'Select the text again to try once more.'
        }`,
        'note-write',
      )(error);
    }
  }
  #isSelected({ doc, startChar, endChar }: Marked): boolean {
    const now = this.#selected();
    return now?.doc === doc && now.startChar === startChar && now.endChar === endChar;
  }
  /** Takes away the selection and the bar of what was marked, not those of what came after it. */
  #done(meant: Marked): void {
    if (this.#isSelected(meant)) meant.doc.getSelection()!.removeAllRanges();
    else if (this.#selected()) return;
    this.closeStrip();
  }
  /** The note that is being written belongs to a highlight that a new one would run over. */
  #isWritten({ add: { anchor }, over }: Extract<Plan, { over: unknown }>): boolean {
    const draft = noteEditor.get();
    if (draft?.bookId !== this.#bookId) return false;
    if (draft.row) return over.some((row) => row.id === draft.row!.id);
    const at = draft.add!.anchor;
    return (
      at.sectionIndex === anchor.sectionIndex &&
      at.startChar < anchor.endChar &&
      at.endChar > anchor.startChar
    );
  }
  recolor = async (id: string, color: AnnotationColor): Promise<void> => {
    if (this.#state.rows.find((r) => r.id === id)?.color === color) return;
    await noteStore
      .update(id, { color })
      .catch(failed('The colour could not be changed.', 'note-write'));
  };

  #touched(id: string): void {
    this.#recent = id;
    this.#writing = null;
  }

  /** Opens the note of the highlight in question, or of the selected text; the highlight comes with it. */
  write = async (): Promise<void> => {
    // The keys pressed again while one writes: this is the note that is meant.
    if (document.activeElement?.closest('[data-note-card]')) return;
    const id = this.#state.strip?.id;
    const lines = this.#state.strip?.lines ?? [];
    if (id) return this.edit(id, lines);
    // What is meant now: by the time an earlier highlight is written, something else can be selected.
    const nothing = !this.#selected() && !this.#match();
    const meant = this.#meant();
    await this.#making;
    if (nothing) {
      if (this.#writing !== null && noteEditor.get()?.id === this.#writing)
        return noteEditor.focus();
      const at = this.#recent && this.locatorOf(this.#recent);
      if (at && this.#hooks.shows(at)) return this.edit(this.#recent!);
    }
    if (typeof meant === 'string') return void toast(meant, { id: SELECT_FIRST });
    const near = this.#linesOf(meant);
    if (!(await noteEditor.free())) return;
    const plan = this.#plan(meant, noteStore.color());
    if (typeof plan === 'string') return void toast(plan, { id: SELECT_FIRST });
    await noteEditor.open('same' in plan ? { row: plan.same } : plan, near);
    this.#writing = noteEditor.get()?.id ?? null;
    this.#done(meant);
  };
  edit = async (id: string, near?: readonly Box[]): Promise<void> => {
    const row = this.#state.rows.find((r) => r.id === id);
    if (!row) return;
    this.#recent = id;
    const { strip } = this.#state;
    await noteEditor.open({ row }, near ?? this.#linesOnPage(id));
    this.#writing = noteEditor.get()?.id ?? null;
    // Saving the note before can take a while: the bar of what was selected since stays.
    if (this.#state.strip?.stamp === strip?.stamp) this.closeStrip();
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

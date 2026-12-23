// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Annotation, AnnotationAddArgs, AnnotationPatch } from '@contract/types';
import { contextOf } from '../../../engine/annotations/anchor';
import type { BookSource } from '../../../engine/book/BookSource';
import { divideTxt, filler } from '../../../engine/book/testTxt';
import { buildSectionText } from '../../../engine/renderers/flow/sectionText';
import { noteEditor } from '../../notes/noteEditor';
import { noteMenu } from '../../notes/noteMenu';
import { noteStore } from '../../notes/noteStore';
import { noteRow } from '../../notes/testRows';
import { progressOf } from './places';
import type { ReaderSession } from './ReaderSession';
import { ReaderNotes, type ReaderNotesHooks } from './readerNotes';

const { ipc, toast, painted } = vi.hoisted(() => ({
  ipc: {
    annotationAdd: vi.fn(),
    annotationUpdate: vi.fn(),
    annotationRemove: vi.fn(),
    annotationsReplace: vi.fn(),
    annotationsList: vi.fn(),
  },
  toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }),
  painted: [] as { title: string; ids: string[] }[],
}));
vi.mock('../../../ipc/commands', async (original) => ({ ...(await original<object>()), ...ipc }));
vi.mock('sonner', () => ({ toast }));
vi.mock('../../../engine/annotations/paint', async (original) => ({
  ...(await original<object>()),
  paintNotes: (doc: Document, _text: unknown, spans: { id: string }[]) =>
    painted.push({ title: doc.title, ids: spans.map((s) => s.id) }),
  clearNotes: (doc: Document) => painted.push({ title: doc.title, ids: [] }),
}));

const html = (body: string) => `<html><head><title>t</title></head><body>${body}</body></html>`;
const ONE = '<p>It was a bright cold day in April.</p><p>He laughed.</p>';
const TWO = '<p>The hallway smelt of boiled cabbage.</p><p>He laughed.</p>';
/** The same as one section: where chapters are found in it, ONE is the second of them. */
const WHOLE = TWO + ONE;
const plain = (body: string) => body.replace(/<[^>]+>/g, '');
/** A place in a text of these sections, as a part of all of it. */
const progressIn = (sizes: number[], sectionIndex: number, charOffset: number) =>
  progressOf(sizes, { sectionIndex, charOffset, progress: 0 });
const sizesOf = (of: BookSource) => of.sections.map((s) => s.size);
const source = (format: 'txt' | 'epub', ...sections: string[]) =>
  ({
    format,
    metadata: { title: '' },
    toc: [],
    sections: sections.map((s, i) => ({
      id: String(i),
      linear: true,
      size: plain(s).length,
      load: async () => '',
      unload: () => undefined,
      createDocument: async () => {
        if (s === 'broken') throw new Error('broken');
        return new DOMParser().parseFromString(html(s), 'text/html');
      },
    })),
    resolveHref: () => null,
    splitTOCHref: (href: string) => [href],
    destroy: () => undefined,
  }) as unknown as BookSource;
/**
 * A highlight of `quote` as the reader makes it from this text (where it stands last). Unless it is
 * said otherwise, the section is the whole book.
 */
const marked = (
  id: string,
  sectionIndex: number,
  body: string,
  quote: string,
  more: Partial<Annotation> = {},
) => {
  const text = plain(body);
  const startChar = text.lastIndexOf(quote);
  const endChar = startChar + quote.length;
  return noteRow(id, {
    quote,
    prefix: text.slice(0, startChar).slice(-64),
    suffix: text.slice(endChar, endChar + 64),
    anchor: {
      sectionIndex,
      startChar,
      endChar,
      cfi: null,
      progress: progressIn([text.length], 0, startChar),
      chapterTitle: `Chapter ${sectionIndex}`,
    },
    ...more,
  });
};

let rows: Annotation[];
let notes: ReaderNotes;
let surface: HTMLElement;
/** The text as it is now. */
let shown: BookSource | null;
/** What the session answers, where a test needs something else. */
let hooks: Partial<ReaderNotesHooks>;
const open = async (...list: Annotation[]) => {
  rows = list;
  notes = new ReaderNotes('b'.repeat(32), surface, {
    colors: () => ({}) as never,
    describe: ({ sectionIndex, charOffset }) => ({
      chapter: `Chapter ${sectionIndex}`,
      progress: progressIn(sizesOf(shown!), sectionIndex, charOffset),
      sure: true,
    }),
    cfi: () => 'epubcfi(/6/2)',
    shows: () => true,
    start: () => null,
    match: () => null,
    taken: () => false,
    ...hooks,
  });
  const show = notes.useSource.bind(notes);
  notes.useSource = (book) => show((shown = book));
  await notes.load();
};
const checked = async () => {
  await vi.advanceTimersByTimeAsync(2000);
  await noteStore.settled();
};
/** A section on the page. */
function mount(index: number, body: string) {
  const iframe = document.createElement('iframe');
  surface.append(iframe);
  const doc = iframe.contentDocument!;
  doc.write(html(body));
  doc.close();
  doc.title = String(index);
  const rect = { left: 10, top: 100, right: 60, bottom: 120, width: 50, height: 20 } as DOMRect;
  const { prototype } = (doc.defaultView as unknown as { Range: typeof Range }).Range;
  prototype.getClientRects = () => [rect] as unknown as DOMRectList;
  prototype.getBoundingClientRect = () => rect;
  notes.loaded({ index, doc } as never);
  return doc;
}
function select(doc: Document, from: string, to = from) {
  const nodes = [...doc.querySelectorAll('p')].map((p) => p.firstChild as Text);
  const start = nodes.find((n) => n.data.includes(from))!;
  const end = nodes.find((n) => n.data.includes(to))!;
  doc
    .getSelection()!
    .setBaseAndExtent(start, start.data.indexOf(from), end, end.data.indexOf(to) + to.length);
}
const lastPaint = (title: number) => painted.findLast((p) => p.title === String(title))?.ids;

beforeEach(() => {
  hooks = {};
  vi.useFakeTimers();
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  painted.length = 0;
  noteStore.reset();
  noteEditor.discard();
  document.body.innerHTML = '<div></div>';
  surface = document.body.firstElementChild as HTMLElement;
  surface.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600 }) as DOMRect;
  let next = 100;
  ipc.annotationsList.mockImplementation(async () => ({ annotations: rows, books: [] }));
  ipc.annotationAdd.mockImplementation(async (args: AnnotationAddArgs) => ({
    ...args,
    id: String(next++),
    createdAt: 1,
    updatedAt: 1,
  }));
  ipc.annotationUpdate.mockImplementation(async (from: Annotation, patch: AnnotationPatch) => ({
    ...from,
    ...patch,
    updatedAt: from.updatedAt + 1,
  }));
  ipc.annotationRemove.mockResolvedValue(null);
  ipc.annotationsReplace.mockImplementation(async (add: AnnotationAddArgs[]) =>
    add.map((args) => ({ createdAt: 1, ...args, id: String(next++), updatedAt: 1 })),
  );
});
afterEach(() => {
  notes.dispose();
  vi.useRealTimers();
});

describe('highlights in a text that changes', () => {
  it('follow their words into another section, with chapter and progress', async () => {
    await open(marked('1', 0, WHOLE, 'He laughed.'));
    notes.useSource(source('txt', TWO, ONE)); // divided anew: what was first is second
    notes.mounted();
    await checked();
    expect(notes.getState().rows[0]!.anchor).toMatchObject({
      sectionIndex: 1,
      progress: progressIn([plain(WHOLE).length], 0, plain(WHOLE).lastIndexOf('He laughed.')),
      chapterTitle: 'Chapter 1',
    });
    expect(notes.getState().lost.size).toBe(0);
  });
  it('stay where they were found: the place on the old pages is not written over it', async () => {
    const REST = '<p>Something else that is long enough to have this.</p>';
    const sizes = [ONE, TWO + REST].map((part) => plain(part).length);
    const row = marked('1', 1, TWO + REST, 'He laughed.');
    const progress = progressIn(sizes, 1, row.anchor.startChar);
    await open({ ...row, anchor: { ...row.anchor, progress } });
    notes.useSource(source('txt', ONE + TWO, REST)); // the old place is in another chapter now
    notes.mounted();
    await checked();
    const startChar = plain(ONE + TWO).lastIndexOf('He laughed.');
    const place = { sectionIndex: 0, startChar, chapterTitle: 'Chapter 0', progress };
    expect(ipc.annotationUpdate).toHaveBeenCalledOnce();
    expect(ipc.annotationUpdate.mock.lastCall![1]).toMatchObject({ anchor: place });
    expect(notes.getState().rows[0]!.anchor).toMatchObject(place);
  });
  it('are not gone to before their places are known', async () => {
    await open(marked('1', 0, WHOLE, 'He laughed.'));
    notes.useSource(source('txt', TWO, ONE));
    notes.mounted();
    expect(notes.locatorOf('1')).toBeNull();
    await checked();
    expect(notes.locatorOf('1')).toMatchObject({ sectionIndex: 1 });
  });
  it('are looked for again, not called lost, while a part of the text cannot be read', async () => {
    let broken = true;
    await open(marked('1', 0, WHOLE, 'He laughed.'));
    const book = source('txt', TWO, ONE);
    const read = book.sections[1]!.createDocument;
    book.sections[1]!.createDocument = async () => {
      if (broken) throw new Error('disk');
      return read();
    };
    notes.useSource(book);
    notes.mounted();
    await checked();
    expect(notes.getState()).toMatchObject({ lost: new Set(), unread: new Set(['1']) });
    expect(notes.locatorOf('1')).toBeNull();
    expect(ipc.annotationUpdate).not.toHaveBeenCalled();
    broken = false;
    await vi.advanceTimersByTimeAsync(6000);
    await noteStore.settled();
    expect(notes.getState().unread.size).toBe(0);
    expect(notes.locatorOf('1')).toMatchObject({ sectionIndex: 1 });
  });
  it('are looked for at once when the part that could not be read is on the page', async () => {
    let broken = true;
    await open(marked('1', 0, WHOLE, 'He laughed.'));
    const book = source('txt', TWO, ONE);
    const read = book.sections[1]!.createDocument;
    book.sections[1]!.createDocument = async () => {
      if (broken) throw new Error('disk');
      return read();
    };
    notes.useSource(book);
    notes.mounted();
    await checked();
    broken = false;
    mount(1, ONE);
    await vi.advanceTimersByTimeAsync(700);
    await noteStore.settled();
    expect(lastPaint(1)).toEqual(['1']);
  });
  it('are not called lost when the place that was found could not be stored', async () => {
    await open(marked('1', 0, WHOLE, 'He laughed.'));
    ipc.annotationUpdate.mockRejectedValue({ code: 'DB_ERROR', message: '' });
    notes.useSource(source('txt', TWO, ONE));
    notes.mounted();
    await checked();
    expect(ipc.annotationUpdate).toHaveBeenCalledOnce();
    expect(notes.getState()).toMatchObject({ lost: new Set(), unread: new Set(['1']) });
  });
  it('keep their anchor while their words are nowhere, and are back when the text is', async () => {
    const row = marked('1', 0, ONE, 'He laughed.', { note: 'mine' });
    await open(row);
    notes.useSource(source('txt', '<p>ÿþ garbled</p>'));
    notes.mounted();
    await checked();
    expect([...notes.getState().lost]).toEqual(['1']);
    expect(notes.getState().rows).toEqual([row]);
    expect(notes.locatorOf('1')).toBeNull();
    expect(ipc.annotationUpdate).not.toHaveBeenCalled();
    notes.useSource(source('txt', ONE, TWO));
    notes.mounted();
    await checked();
    expect(notes.getState().lost.size).toBe(0);
    expect(notes.locatorOf('1')).toMatchObject({ sectionIndex: 0 });
  });
  it('are not judged by a text that is gone while it was being looked through', async () => {
    await open(marked('1', 0, WHOLE, 'He laughed.'));
    const old = source('txt', TWO, ONE);
    let gone!: (error: Error) => void;
    old.sections[0]!.createDocument = () => new Promise((_, no) => (gone = no));
    notes.useSource(old);
    notes.mounted();
    await vi.advanceTimersByTimeAsync(700);
    notes.useSource(source('txt', WHOLE));
    gone(new Error('TXT source destroyed'));
    await vi.advanceTimersByTimeAsync(10);
    expect(notes.getState().unread.size).toBe(0);
    notes.mounted();
    const at = notes.whenPlaced('1');
    await checked();
    expect(await at).toMatchObject({ sectionIndex: 0 });
  });
  it('are not called lost because a section cannot be read', async () => {
    await open(marked('1', 0, ONE, 'He laughed.'));
    notes.useSource(source('txt', 'broken', TWO));
    notes.mounted();
    await checked();
    expect(notes.getState().lost.size).toBe(0);
    expect(ipc.annotationUpdate).not.toHaveBeenCalled();
  });
  it('are not drawn on other words that stand at the same place', async () => {
    await open(marked('1', 0, ONE, 'bright cold'));
    notes.useSource(source('txt', TWO));
    mount(0, TWO);
    expect(lastPaint(0)).toBeUndefined();
    mount(1, ONE);
    expect(lastPaint(1)).toBeUndefined();
  });
  it('are put in their new places in one go, however many there are', async () => {
    const body = `<p>${Array.from({ length: 300 }, (_, i) => `word${i}.`).join(' ')}</p>`;
    await open(...Array.from({ length: 300 }, (_, i) => marked(String(i + 1), 0, TWO + body, `word${i}.`)));
    notes.useSource(source('txt', TWO, body));
    mount(1, body);
    notes.mounted();
    painted.length = 0;
    const told = vi.fn();
    notes.subscribe(told);
    await checked();
    expect(ipc.annotationUpdate).toHaveBeenCalledTimes(300);
    expect(notes.getState().rows.every((row) => row.anchor.sectionIndex === 1)).toBe(true);
    expect(lastPaint(1)).toHaveLength(300);
    expect(painted.length).toBeLessThan(4);
    expect(told.mock.calls.length).toBeLessThan(6);
  });
  it('are looked for before a book that was opened for one goes there', async () => {
    await open(marked('1', 0, WHOLE, 'He laughed.'));
    notes.useSource(source('txt', TWO, ONE));
    notes.mounted();
    const at = notes.whenPlaced('1');
    await checked();
    expect(await at).toMatchObject({ sectionIndex: 1 });
  });
});

describe('a chapter that is in a TXT twice', () => {
  const SAME = filler(250, 7);
  /** In the middle of it. */
  const QUOTE = 'w700015 w700016';
  const book = (first: number, between = '') =>
    `Chapter 1\n${filler(first)}\nChapter 2\n${SAME}\n${between}Chapter 3\n${SAME}\nChapter 4\n${filler(700_000, 2)}\n`;
  const ALL = /^Chapter [1-4]$/;
  const WITHOUT_2 = /^Chapter [134]$/;
  /** A highlight in chapter 2, as it was made. */
  const placed = async (text: string, quote = QUOTE) => {
    const old = divideTxt(text, ALL);
    const doc = await old.sections[1]!.createDocument();
    const words = quote.replace('\n', ''); // on the page a new paragraph is no character
    const row = marked('1', 1, doc.body.textContent!, words, { quote, note: 'mine' });
    const { startChar, endChar } = row.anchor;
    return {
      ...row,
      ...contextOf(doc, buildSectionText(doc), startChar, endChar),
      anchor: { ...row.anchor, progress: progressIn(sizesOf(old), 1, startChar) },
    };
  };
  const reopen = async (row: Annotation, now: BookSource) => {
    hooks = {
      describe: ({ sectionIndex, charOffset }) => ({
        chapter: shown!.toc[sectionIndex]!.label,
        progress: progressIn(sizesOf(shown!), sectionIndex, charOffset),
        sure: true,
      }),
    };
    await open(row);
    notes.useSource(now);
    const doc = mount(1, (await now.sections[1]!.createDocument()).body.innerHTML);
    expect(lastPaint(1)).toBeUndefined(); // not even for a moment
    notes.mounted();
    await checked();
    await vi.waitFor(() =>
      expect(notes.getState().lost.size + ipc.annotationUpdate.mock.calls.length).toBeGreaterThan(
        0,
      ),
    );
    await noteStore.settled();
    return doc;
  };

  it.each([150, 3000, 8000])(
    'keeps its highlight when the other copy gets its number (%i)',
    async (first) => {
      const now = divideTxt(book(first), WITHOUT_2);
      await reopen(await placed(book(first)), now);
      const [row] = notes.getState().rows;
      expect(row!.anchor).toMatchObject({ sectionIndex: 0, chapterTitle: 'Chapter 1' });
      const text = (await now.sections[0]!.createDocument()).body.textContent!;
      expect(text.slice(row!.anchor.startChar, row!.anchor.endChar)).toBe(QUOTE);
      expect(notes.getState().lost.size).toBe(0);
      expect(lastPaint(1)).toBeUndefined();
    },
  );
  it('is said to be uncertain when the copies are too close to tell them apart', async () => {
    // Lines are joined since, so many that the nearest of the two is the wrong one.
    const now = divideTxt(book(20_000), WITHOUT_2, true);
    const row = await placed(book(20_000));
    await reopen(row, now);
    expect(notes.getState().rows).toEqual([row]);
    expect([...notes.getState().lost]).toEqual(['1']);
    expect([...notes.getState().unsure]).toEqual(['1']);
    expect(notes.locatorOf('1')).toBeNull();
    expect(lastPaint(1)).toBeUndefined(); // the copy that has its number now
    expect(notes.markOf(1, row.anchor.startChar, row.anchor.endChar)).toBeNull();
    // Divided as before, there is no doubt.
    notes.useSource(divideTxt(book(20_000), ALL));
    notes.mounted();
    await checked();
    expect(notes.getState()).toMatchObject({ lost: new Set(), unsure: new Set() });
    expect(notes.locatorOf('1')).toMatchObject({ sectionIndex: 1 });
  });
  it('does not take the only copy that is left for the one that was marked', async () => {
    // A chapter now begins within the words that were marked; the copy far behind is whole.
    const [before, after] = QUOTE.split(' ') as [string, string];
    const line = (words: string) => words.replace(QUOTE, `${before}\n${after}`);
    const text = line(book(150, `${filler(5000, 3)}\n`)).replace(`${after} `, `${after}\n`);
    const row = await placed(text, `${before}\n${after}`);
    await reopen(row, divideTxt(text, /^Chapter [1-4]$|^w700016$/));
    expect(notes.getState().rows).toEqual([row]);
    expect([...notes.getState().unsure]).toEqual(['1']);
  });
});

describe('a highlight that is brought back when the text was divided anew since', () => {
  const PARTS = [1, 5, 7, 2].map((seed, i) => `Chapter ${i + 1}\n${filler(3000, seed)}\n`);
  const ALL = /^Chapter [1-4]$/;
  const SAME = filler(250, 7);
  const inChapter = async (id: string, of: BookSource, section: number, quote: string) => {
    const doc = await of.sections[section]!.createDocument();
    const row = marked(id, section, doc.body.textContent!, quote);
    const { startChar, endChar } = row.anchor;
    const progress = progressIn(sizesOf(of), section, startChar);
    const chapterTitle = `Chapter ${section + 1}`;
    return {
      ...row,
      ...contextOf(doc, buildSectionText(doc), startChar, endChar),
      anchor: { ...row.anchor, progress, chapterTitle },
    };
  };
  const show = (now: BookSource) => {
    notes.useSource(now);
    notes.mounted();
  };
  beforeEach(() => {
    hooks = {
      describe: ({ sectionIndex, charOffset }) => ({
        chapter: shown!.toc[sectionIndex]!.label,
        progress: progressIn(sizesOf(shown!), sectionIndex, charOffset),
        sure: true,
      }),
    };
  });
  it('keeps the place it had, also while the places are being looked through', async () => {
    const old = divideTxt(PARTS.join(''), ALL);
    const one = await inChapter('1', old, 2, 'w700020 w700021');
    await open(one, await inChapter('2', old, 3, 'w200020 w200021'));
    show(old);
    await checked();
    const gone = await noteStore.remove(one);
    const now = divideTxt(PARTS.join(''), /^Chapter [134]$/);
    const last = now.sections[2]!;
    const read = last.createDocument;
    let go!: () => void;
    last.createDocument = async () => {
      await new Promise<void>((done) => (go = done));
      return (last.createDocument = read)();
    };
    show(now);
    await vi.advanceTimersByTimeAsync(700);
    await noteStore.restore(gone);
    const at = notes.whenPlaced('100');
    go();
    await checked();
    const mine = () => notes.getState().rows.find((r) => r.id === '100')!.anchor;
    expect(mine()).toMatchObject({ sectionIndex: 1, chapterTitle: 'Chapter 3' });
    expect(await at).toMatchObject({ sectionIndex: 1 });
    expect(notes.getState().lost.size).toBe(0);
    show(old);
    await checked();
    expect(mine()).toMatchObject(one.anchor);
  });
  it('is looked for, whatever was said of it in the text before', async () => {
    const text = `Chapter 1\n${filler(20_000)}\nChapter 2\n${SAME}\nChapter 3\n${SAME}\nChapter 4\nEnd\n`;
    const old = divideTxt(text, ALL);
    const row = await inChapter('1', old, 1, 'w700015 w700016');
    await open(row);
    show(divideTxt(text, /^Chapter [134]$/, true));
    await checked();
    await vi.waitFor(() => expect([...notes.getState().unsure]).toEqual(['1']));
    const gone = await noteStore.remove(row);
    show(old);
    await checked();
    await noteStore.restore(gone);
    await checked();
    expect(notes.getState().lost.size).toBe(0);
    expect(notes.locatorOf('100')).toMatchObject({ sectionIndex: 1 });
  });
});

describe('highlighting selected text', () => {
  beforeEach(async () => {
    await open();
    notes.useSource(source('epub', ONE, TWO));
    notes.mounted();
  });
  it('keeps the words, their surroundings and the place', async () => {
    const doc = mount(0, ONE);
    select(doc, ' bright cold ');
    await notes.highlight('blue');
    expect(ipc.annotationAdd).toHaveBeenCalledWith({
      bookId: 'b'.repeat(32),
      anchor: {
        sectionIndex: 0,
        startChar: 9,
        endChar: 20,
        cfi: 'epubcfi(/6/2)',
        progress: progressIn([plain(ONE).length, plain(TWO).length], 0, 9),
        chapterTitle: 'Chapter 0',
      },
      quote: 'bright cold',
      prefix: expect.stringContaining('It was a '),
      suffix: expect.stringContaining(' day in April.'),
      color: 'blue',
      note: null,
    });
    expect(lastPaint(0)).toEqual(['100']);
    expect(doc.getSelection()!.isCollapsed).toBe(true);
    expect(noteStore.color()).toBe('blue');
  });
  it('gives the same passage another colour instead of a second highlight', async () => {
    const doc = mount(0, ONE);
    for (const color of ['blue', 'rose'] as const) {
      select(doc, 'bright cold');
      await notes.highlight(color);
    }
    expect(notes.getState().rows.map((r) => r.color)).toEqual(['rose']);
  });
  it('makes one highlight however often it is asked before the first is written', async () => {
    const doc = mount(0, ONE);
    select(doc, 'bright cold');
    await Promise.all([notes.highlight('green'), notes.highlight('green')]);
    expect(ipc.annotationAdd).toHaveBeenCalledOnce();
    expect(ipc.annotationUpdate).not.toHaveBeenCalled();
    select(doc, 'He laughed.');
    await Promise.all([notes.highlight('green'), notes.highlight('rose'), notes.write()]);
    expect(ipc.annotationAdd).toHaveBeenCalledTimes(2);
    expect(notes.getState().rows.map((r) => r.color)).toEqual(['green', 'rose']);
    expect(noteEditor.get()).toMatchObject({ row: { id: '101' } });
  });
  describe('while an earlier one is still being written', () => {
    /** What was selected when the write was asked for; the answer comes when `go` is called. */
    const slow = () => {
      let go!: () => void;
      const answer = ipc.annotationAdd.getMockImplementation()!;
      ipc.annotationAdd.mockImplementationOnce(async (args) => {
        await new Promise<void>((done) => (go = done));
        return answer(args);
      });
      return () => go();
    };
    it('opens the note of what was selected when it was asked for', async () => {
      const doc = mount(0, ONE);
      const go = slow();
      select(doc, 'bright cold');
      const first = notes.highlight('green');
      await vi.advanceTimersByTimeAsync(0);
      select(doc, 'He laughed.');
      const second = notes.write();
      go();
      await Promise.all([first, second]);
      expect(noteEditor.get()).toMatchObject({ quote: 'He laughed.', row: null });
      expect(notes.getState().rows.map((r) => r.quote)).toEqual(['bright cold']);
    });
    it('leaves alone what was selected since, and the bar at it', async () => {
      const doc = mount(0, ONE);
      const go = slow();
      select(doc, 'bright cold');
      const first = notes.highlight('green');
      await vi.advanceTimersByTimeAsync(0);
      select(doc, 'He laughed.');
      doc.dispatchEvent(new Event('selectionchange'));
      await vi.advanceTimersByTimeAsync(400);
      expect(notes.getState().strip).toMatchObject({ id: null });
      go();
      await first;
      expect(doc.getSelection()!.toString()).toBe('He laughed.');
      expect(notes.getState().strip).toMatchObject({ id: null });
    });
    it('leaves alone what is selected while the note before is saved', async () => {
      const doc = mount(0, ONE);
      select(doc, 'bright cold');
      await notes.write();
      noteEditor.edit({ text: 'First' });
      const go = slow();
      select(doc, 'April');
      const second = notes.write();
      await vi.advanceTimersByTimeAsync(0);
      select(doc, 'He laughed.');
      go();
      await second;
      expect(noteEditor.get()).toMatchObject({ quote: 'April' });
      expect(doc.getSelection()!.toString()).toBe('He laughed.');
    });
    it('leaves alone the bar at what is selected while another note is asked for', async () => {
      const doc = mount(0, ONE);
      select(doc, 'bright cold');
      await notes.highlight('green');
      select(doc, 'April');
      await notes.write();
      noteEditor.edit({ text: 'First' });
      const go = slow();
      const second = notes.edit('100');
      await vi.advanceTimersByTimeAsync(0);
      select(doc, 'He laughed.');
      doc.dispatchEvent(new Event('selectionchange'));
      await vi.advanceTimersByTimeAsync(400);
      go();
      await second;
      expect(noteEditor.get()).toMatchObject({ row: { id: '100' } });
      expect(notes.getState().strip).toMatchObject({ id: null });
    });
    it('does not say that the text is still selected when it is not', async () => {
      const doc = mount(0, ONE);
      ipc.annotationAdd.mockRejectedValueOnce({ code: 'DB_ERROR', message: '' });
      select(doc, 'bright cold');
      const first = notes.highlight('green');
      select(doc, 'He laughed.');
      await first;
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('Select the text again'),
        expect.anything(),
      );
    });
  });
  it('makes one highlight of all that it runs over, and takes it apart again', async () => {
    const doc = mount(0, ONE);
    select(doc, 'a bright');
    await notes.highlight('amber');
    await noteStore.update('100', { note: 'First' });
    select(doc, 'day in');
    await notes.highlight('green');
    await noteStore.update('101', { note: 'Second' });
    select(doc, 'bright cold day');
    await notes.highlight('blue');
    expect(notes.getState().rows).toMatchObject([
      { quote: 'a bright cold day in', color: 'blue', note: 'First\n\nSecond' },
    ]);
    expect(notes.getState().rows[0]!.prefix).toBe('It was ');
    const { action } = toast.mock.lastCall![1] as { action: { onClick(): void } };
    action.onClick();
    await noteStore.settled();
    expect(notes.getState().rows).toMatchObject([
      { quote: 'a bright', color: 'amber', note: 'First' },
      { quote: 'day in', color: 'green', note: 'Second' },
    ]);
  });
  it('colours the highlight that the selection is a part of', async () => {
    const doc = mount(0, ONE);
    select(doc, 'a bright cold day');
    await notes.highlight('amber');
    select(doc, 'cold');
    await notes.highlight('rose');
    expect(notes.getState().rows).toMatchObject([{ quote: 'a bright cold day', color: 'rose' }]);
    expect(ipc.annotationAdd).toHaveBeenCalledOnce();
  });
  it('keeps the highlights as they were when they cannot be joined', async () => {
    const doc = mount(0, ONE);
    select(doc, 'a bright');
    await notes.highlight('amber');
    ipc.annotationsReplace.mockRejectedValueOnce({ code: 'DB_ERROR', message: '' });
    select(doc, 'bright cold');
    await notes.highlight('blue');
    expect(notes.getState().rows).toMatchObject([{ quote: 'a bright', color: 'amber' }]);
    expect(doc.getSelection()!.toString()).toBe('bright cold');
    expect(toast.error).toHaveBeenCalledOnce();
  });
  it('writes a note for all that the selection runs over, and joins when it is saved', async () => {
    const doc = mount(0, ONE);
    select(doc, 'a bright');
    await notes.highlight('amber');
    await noteStore.update('100', { note: 'First' });
    select(doc, 'bright cold');
    await notes.write();
    expect(noteEditor.get()).toMatchObject({ quote: 'a bright cold', text: 'First' });
    expect(noteEditor.changed()).toBe(false);
    expect(notes.getState().rows).toHaveLength(1);
    noteEditor.edit({ text: 'First, and more' });
    await noteEditor.save();
    expect(notes.getState().rows).toMatchObject([
      { quote: 'a bright cold', note: 'First, and more' },
    ]);
  });
  it('saves what is being written before its highlight is joined', async () => {
    const doc = mount(0, ONE);
    select(doc, 'a bright');
    await notes.write();
    noteEditor.edit({ text: 'Typed' });
    select(doc, 'bright cold');
    await notes.highlight('green');
    expect(noteEditor.get()).toBeNull();
    expect(notes.getState().rows).toMatchObject([
      { quote: 'a bright cold', color: 'green', note: 'Typed' },
    ]);
  });
  it('takes the match of a search where nothing is selected', async () => {
    const at = plain(ONE).indexOf('cold day');
    hooks = { match: () => ({ sectionIndex: 0, charOffset: at, length: 8 }) };
    notes.dispose();
    await open();
    notes.useSource(source('epub', ONE));
    notes.mounted();
    mount(0, ONE);
    await notes.highlight('green');
    expect(notes.getState().rows).toMatchObject([{ quote: 'cold day', color: 'green' }]);
    expect(toast).toHaveBeenCalledWith('Highlighted', expect.anything());
    await notes.write();
    expect(noteEditor.get()).toMatchObject({ row: { quote: 'cold day' } });
  });
  describe('when the selected text is out of sight', () => {
    let doc: Document;
    const away = async (match: ReturnType<ReaderNotesHooks['match']>) => {
      hooks = { match: () => match };
      notes.dispose();
      await open();
      notes.useSource(source('epub', ONE));
      notes.mounted();
      doc = mount(0, ONE);
      select(doc, 'It was');
      const { prototype } = (doc.defaultView as unknown as { Range: typeof Range }).Range;
      const line = (top: number) => [{ left: 10, top, right: 60, bottom: top + 20 }] as unknown as DOMRectList;
      prototype.getClientRects = function (this: Range) {
        return line(this.toString() === 'It was' ? -5000 : 100);
      };
    };
    const cold = { sectionIndex: 0, charOffset: plain(ONE).indexOf('cold day'), length: 8 };
    it('takes the match that is on the page, to colour it and to write about it', async () => {
      await away(cold);
      await notes.write();
      expect(noteEditor.get()).toMatchObject({ quote: 'cold day' });
      noteEditor.discard();
      select(doc, 'It was');
      await notes.highlight('green');
      expect(notes.getState().rows).toMatchObject([{ quote: 'cold day' }]);
    });
    it('asks for a selection when there is no match either', async () => {
      await away(null);
      await notes.highlight('green');
      await notes.write();
      expect(ipc.annotationAdd).not.toHaveBeenCalled();
      expect(noteEditor.get()).toBeNull();
      expect(toast).toHaveBeenCalledTimes(2);
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('Select some text first'), expect.anything());
    });
  });
  it('leaves out of the quotation what a style hides', async () => {
    const body = '<p>Visible <span style="display:none">INVISIBLE </span>words\nhere.</p>';
    const doc = mount(0, body);
    const nodes = doc.querySelector('p')!.childNodes;
    doc.getSelection()!.setBaseAndExtent(nodes[0]!, 0, nodes[2]!, 11);
    await notes.highlight();
    expect(notes.getState().rows).toMatchObject([
      { quote: 'Visible words here.', anchor: { startChar: 0, endChar: 29 } },
    ]);
    expect(lastPaint(0)).toEqual(['100']);
  });
  it('keeps the selection when it cannot be saved', async () => {
    const doc = mount(0, ONE);
    select(doc, 'bright cold');
    ipc.annotationAdd.mockRejectedValueOnce({ code: 'DB_ERROR', message: '' });
    await notes.highlight();
    expect(doc.getSelection()!.toString()).toBe('bright cold');
    expect(toast.error).toHaveBeenCalledOnce();
  });
  it('refuses a selection that was drawn into the next section, and keeps it', async () => {
    const doc = mount(0, ONE);
    const next = mount(1, TWO);
    document.elementFromPoint = () => next.defaultView!.frameElement;
    const win = doc.defaultView!;
    const Press = (win as unknown as { MouseEvent: typeof MouseEvent }).MouseEvent;
    win.dispatchEvent(new Press('pointerdown', { button: 0 }));
    select(doc, 'laughed.');
    win.dispatchEvent(new Press('pointerup', { button: 0 }));
    await vi.advanceTimersByTimeAsync(400);
    expect(notes.getState().strip).toMatchObject({ id: null });
    await notes.highlight('green');
    await notes.write();
    expect(ipc.annotationAdd).not.toHaveBeenCalled();
    expect(noteEditor.get()).toBeNull();
    expect(toast).toHaveBeenCalledWith(
      expect.stringContaining('inside one chapter'),
      expect.anything(),
    );
    expect(doc.getSelection()!.toString()).toBe('laughed.');
    // Made shorter with the keyboard, it is one inside the chapter, also before the bar is back.
    select(doc, 'laughed');
    await notes.highlight('green');
    expect(notes.getState().rows).toMatchObject([{ quote: 'laughed' }]);
  });
  it('shows the bar only when the button is up, and not between the clicks of a double click', async () => {
    const doc = mount(0, ONE);
    document.elementFromPoint = () => doc.defaultView!.frameElement;
    const win = doc.defaultView!;
    const Press = (win as unknown as { MouseEvent: typeof MouseEvent }).MouseEvent;
    const press = (type: string) => win.dispatchEvent(new Press(type, { button: 0 }));
    press('pointerdown');
    select(doc, 'bright');
    await vi.advanceTimersByTimeAsync(1000);
    expect(notes.getState().strip).toBeNull();
    press('pointerup');
    await vi.advanceTimersByTimeAsync(100);
    press('pointerdown');
    press('pointerup');
    expect(notes.getState().strip).toBeNull();
    await vi.advanceTimersByTimeAsync(300);
    expect(notes.getState().strip).not.toBeNull();
  });
  it('stays with the note that is being written when it is asked for one again', async () => {
    const doc = mount(0, ONE);
    select(doc, 'It was');
    await notes.highlight('green');
    select(doc, 'bright cold');
    await notes.write();
    noteEditor.edit({ text: 'for the second' });
    const { id } = noteEditor.get()!;
    await notes.write(); // the focus is in the text
    expect(noteEditor.get()).toMatchObject({ id, focus: 1 });
    const card = document.body.appendChild(document.createElement('aside'));
    card.dataset.noteCard = '';
    const field = card.appendChild(document.createElement('textarea'));
    field.focus();
    select(doc, 'He laughed.');
    await notes.write(); // it is in the note, and something is still selected
    expect(noteEditor.get()).toMatchObject({ id, text: 'for the second' });
    expect(ipc.annotationAdd).toHaveBeenCalledOnce();
    // Saved, it is the highlight that was made last.
    card.remove();
    doc.getSelection()!.removeAllRanges();
    await noteEditor.save();
    await notes.write();
    expect(noteEditor.get()).toMatchObject({ row: { note: 'for the second' } });
  });
  it('writes about the highlight made after a note was opened, not on that note', async () => {
    const doc = mount(0, ONE);
    select(doc, 'It was');
    await notes.write();
    select(doc, 'bright cold');
    await notes.highlight('green');
    await notes.write();
    expect(noteEditor.get()).toMatchObject({ row: { quote: 'bright cold' } });
  });
  it('draws the passage a note is being written for, and nothing is saved yet', async () => {
    const doc = mount(0, ONE);
    select(doc, 'bright cold');
    await notes.write();
    expect(noteEditor.get()).toMatchObject({ quote: 'bright cold', row: null });
    expect(lastPaint(0)).toHaveLength(1);
    noteEditor.discard();
    expect(lastPaint(0)).toEqual([]);
    expect(ipc.annotationAdd).not.toHaveBeenCalled();
  });
});

describe('a highlight that is clicked', () => {
  it('opens its bar; the press on another one goes on to it, one on the same or elsewhere does not', async () => {
    await open(marked('1', 0, ONE, 'bright cold'));
    notes.useSource(source('epub', ONE));
    mount(0, ONE);
    expect(notes.clicked(0, 300, 110)).toBe(false);
    expect(notes.clicked(0, 20, 110)).toBe(true);
    expect(notes.getState().strip).toMatchObject({
      id: '1',
      lines: [{ left: 10, top: 100, right: 60, bottom: 120 }],
      at: { x: 20, y: 110 },
    });
    const at = (x: number, y: number) => ({ button: 0, shiftKey: false, touch: false, x, y, consumed: false as const });
    expect(notes.passes(at(20, 110))).toBe(false);
    expect(notes.passes(at(300, 110))).toBe(false);
    notes.closeStrip();
    // The bar of selected text: only Shift goes on, it makes the selection longer.
    select(mount(0, ONE), 'He laughed.');
    await vi.advanceTimersByTimeAsync(400);
    expect(notes.getState().strip).toMatchObject({ id: null });
    expect(notes.passes(at(20, 110))).toBe(false);
    expect(notes.passes({ ...at(20, 110), shiftKey: true })).toBe(true);
  });
  it('can be removed and brought back, also among those without a place', async () => {
    await open(marked('1', 0, ONE, 'He laughed.'));
    notes.useSource(source('txt', '<p>Other words</p>'));
    notes.mounted();
    await checked();
    await notes.remove('1');
    expect(notes.getState()).toMatchObject({ rows: [], lost: new Set() });
    const { action } = toast.mock.calls[0]![1] as { action: { onClick(): void } };
    action.onClick();
    await noteStore.settled();
    expect([...notes.getState().lost]).toEqual(['100']);
  });
});

describe('what can be done with selected text', () => {
  const menu = (doc: Document, words: string) => {
    select(doc, words);
    const { startChar, endChar, sectionIndex } = notes.current()!;
    const { markItems } = noteMenu({ notes } as unknown as ReaderSession, {});
    return markItems!({ sectionIndex } as never, { start: startChar, end: endChar } as never).map(
      (item) => 'label' in item && item.label,
    );
  };
  const NEW = ['Highlight', 'Add note…'];
  const OWN = ['Edit note…', 'Remove highlight and note'];
  const CAFE = '<p>We met in a café by the river.</p>';
  it('is done to the highlight of these words', async () => {
    await open(marked('1', 0, CAFE, 'café', { note: 'mine' }));
    notes.useSource(source('txt', CAFE));
    const doc = mount(0, CAFE);
    expect(menu(doc, 'café')).toEqual(OWN); // also before all places are checked
    notes.mounted();
    await checked();
    expect(menu(doc, 'café')).toEqual(OWN);
    expect(menu(doc, 'river')).toEqual(NEW);
  });
  it('is not done to one whose words stood there in another encoding', async () => {
    const now = CAFE.replace('é', 'й');
    await open(marked('1', 0, CAFE, 'café', { note: 'mine' }));
    notes.useSource(source('txt', now));
    const doc = mount(0, now);
    expect(menu(doc, 'cafй')).toEqual(NEW);
    notes.mounted();
    await checked();
    expect([...notes.getState().lost]).toEqual(['1']);
    expect(menu(doc, 'cafй')).toEqual(NEW);
  });
});

describe('sections that have left the page', () => {
  it('are let go when the next one is there', async () => {
    await open(marked('1', 0, ONE, 'bright cold'));
    notes.useSource(source('epub', ONE, TWO));
    notes.mounted();
    const asked = vi.fn();
    const first = mount(0, ONE);
    const view = first.defaultView!;
    Object.defineProperty(first, 'defaultView', {
      get: () => (asked(), view.frameElement?.isConnected ? view : null),
    });
    view.frameElement!.remove();
    mount(1, TWO);
    asked.mockClear();
    notes.current(); // asks every section it knows
    expect(asked).not.toHaveBeenCalled();
  });
});

it('says that the list could not be read, and reads it again', async () => {
  ipc.annotationsList.mockRejectedValueOnce({ code: 'DB_ERROR', message: '' });
  await open(noteRow('1'));
  expect(notes.getState().status).toBe('error');
  await notes.load();
  expect(notes.getState()).toMatchObject({ status: 'ready', rows: [{ id: '1' }] });
});

describe('Ctrl+C', () => {
  /** What the browser sends to the document that has the focus; '' when it is left to copy by itself. */
  const copy = (target: Element) => {
    let put = '';
    const e = Object.assign(new Event('copy', { bubbles: true, cancelable: true }), {
      clipboardData: { setData: (_type: string, text: string) => void (put = text) },
    });
    target.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(put !== '');
    return put;
  };
  it('takes the text that is seen selected, wherever the focus is', async () => {
    await open();
    const doc = mount(0, ONE);
    const other = mount(1, TWO);
    expect(copy(surface)).toBe('');
    select(doc, 'bright cold');
    expect(copy(surface)).toBe('bright cold');
    expect(copy(other.body)).toBe('bright cold');
    expect(copy(doc.body)).toBe(''); // the browser does that
  });
  it('leaves a field its own selection', async () => {
    await open();
    select(mount(0, ONE), 'bright cold');
    const field = document.createElement('input');
    field.value = 'zebra';
    document.body.append(field);
    field.setSelectionRange(0, 3);
    expect(copy(field)).toBe('');
    field.setSelectionRange(2, 2);
    expect(copy(field)).toBe('bright cold');
  });
  it('takes nothing that is out of sight, and nothing after the book was closed', async () => {
    await open();
    const doc = mount(0, ONE);
    select(doc, 'bright cold');
    const { prototype } = (doc.defaultView as unknown as { Range: typeof Range }).Range;
    const rects = prototype.getClientRects;
    prototype.getClientRects = () => [{ left: 10, top: -90, right: 60, bottom: -70 }] as unknown as DOMRectList;
    expect(copy(surface)).toBe('');
    prototype.getClientRects = rects;
    expect(copy(surface)).toBe('bright cold');
    notes.dispose();
    expect(copy(surface)).toBe('');
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Annotation, AnnotationAddArgs, AnnotationPatch } from '@contract/types';
import type { BookSource } from '../../../engine/book/BookSource';
import { noteEditor } from '../../notes/noteEditor';
import { noteStore } from '../../notes/noteStore';
import { noteRow } from '../../notes/testRows';
import { ReaderNotes } from './readerNotes';

const { ipc, toast, painted } = vi.hoisted(() => ({
  ipc: {
    annotationAdd: vi.fn(),
    annotationUpdate: vi.fn(),
    annotationRemove: vi.fn(),
    annotationsList: vi.fn(),
  },
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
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
const plain = (body: string) => body.replace(/<[^>]+>/g, '');
const source = (format: 'txt' | 'epub', ...sections: string[]) =>
  ({
    format,
    metadata: { title: '' },
    toc: [],
    sections: sections.map((s, i) => ({
      id: String(i),
      linear: true,
      size: s.length,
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
/** A highlight of `quote` as the reader makes it from this text. */
const marked = (
  id: string,
  sectionIndex: number,
  body: string,
  quote: string,
  more: Partial<Annotation> = {},
) => {
  const text = plain(body);
  const startChar = text.indexOf(quote);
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
      progress: sectionIndex / 2,
      chapterTitle: `Chapter ${sectionIndex}`,
    },
    ...more,
  });
};

let rows: Annotation[];
let notes: ReaderNotes;
let surface: HTMLElement;
const open = async (...list: Annotation[]) => {
  rows = list;
  notes = new ReaderNotes('b'.repeat(32), surface, {
    look: () => ({ marks: {} as never, ink: 'black' }),
    describe: ({ sectionIndex }) => ({
      chapter: `Chapter ${sectionIndex}`,
      progress: sectionIndex / 2,
      sure: true,
    }),
    cfi: () => 'epubcfi(/6/2)',
    shows: () => true,
  });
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
});
afterEach(() => {
  notes.dispose();
  vi.useRealTimers();
});

describe('highlights in a text that changes', () => {
  it('follow their words into another section, with chapter and progress', async () => {
    await open(marked('1', 0, ONE, 'He laughed.'));
    notes.useSource(source('txt', TWO, ONE)); // divided anew: what was first is second
    notes.mounted();
    await checked();
    expect(notes.getState().rows[0]!.anchor).toMatchObject({
      sectionIndex: 1,
      progress: 0.5,
      chapterTitle: 'Chapter 1',
    });
    expect(notes.getState().lost.size).toBe(0);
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
  it('are looked for before a book that was opened for one goes there', async () => {
    await open(marked('1', 0, ONE, 'He laughed.'));
    notes.useSource(source('txt', TWO, ONE));
    notes.mounted();
    const at = notes.whenPlaced('1');
    await checked();
    expect(await at).toMatchObject({ sectionIndex: 1 });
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
        progress: 0,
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
  it('opens its bar, and a second click closes it', async () => {
    await open(marked('1', 0, ONE, 'bright cold'));
    notes.useSource(source('epub', ONE));
    mount(0, ONE);
    expect(notes.clicked(0, 300, 110)).toBe(false);
    expect(notes.clicked(0, 20, 110)).toBe(true);
    expect(notes.getState().strip).toMatchObject({
      id: '1',
      lines: [{ left: 10, top: 100, right: 60, bottom: 120 }],
    });
    surface.dispatchEvent(new Event('pointerdown'));
    expect(notes.getState().strip).toBeNull();
    expect(notes.clicked(0, 20, 110)).toBe(true);
    expect(notes.getState().strip).toBeNull();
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

it('says that the list could not be read, and reads it again', async () => {
  ipc.annotationsList.mockRejectedValueOnce({ code: 'DB_ERROR', message: '' });
  await open(noteRow('1'));
  expect(notes.getState().status).toBe('error');
  await notes.load();
  expect(notes.getState()).toMatchObject({ status: 'ready', rows: [{ id: '1' }] });
});

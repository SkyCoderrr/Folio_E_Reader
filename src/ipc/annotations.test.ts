import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { ANNOTATION_COLORS } from '@contract/types';
import type { AnnotationAddArgs, AnnotationPatch } from '@contract/types';
import addExample from '../../contract/examples/annotation_add.json';
import countExample from '../../contract/examples/annotations_count.json';
import listExample from '../../contract/examples/annotations_list.json';
import { CONTEXT_MAX, contextAround, NOTE_MAX, QUOTE_MAX } from './annotationLimits';
import {
  annotationAdd,
  annotationRemove,
  annotationsCount,
  annotationsList,
  annotationsReplace,
  annotationUpdate,
  textExport,
} from './commands';
import { installMocks } from './mocks';
import { installDevBackend } from './mocks/devBackend';

const example = addExample.args as AnnotationAddArgs;
const invalid = (field: string) => ({ code: 'INVALID_ARGUMENT', details: { field } });

beforeEach(() => {
  vi.stubGlobal('window', { crypto: globalThis.crypto, devicePixelRatio: 1 });
});
afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

it('sends the contract arguments, and the version a change was made from', async () => {
  const spy = vi.fn(() => null);
  mockIPC(spy);
  await annotationsList(null);
  await annotationUpdate({ id: '7', updatedAt: 12 }, { note: null });
  await annotationsReplace([example], [{ id: '7', updatedAt: 12 }]);
  await textExport('Emma.md', 'text');
  expect(spy.mock.calls).toEqual([
    ['annotations_list', { bookId: null }],
    ['annotation_update', { id: '7', expectedUpdatedAt: 12, patch: { note: null } }],
    ['annotations_replace', { add: [example], remove: [{ id: '7', expectedUpdatedAt: 12 }] }],
    ['text_export', { suggestedName: 'Emma.md', text: 'text' }],
  ]);
});

it('starts from the contract examples', async () => {
  installMocks();
  expect(await annotationsList(null)).toEqual(listExample.result);
  expect(await annotationsCount(countExample.args.bookIds)).toEqual([
    { bookId: example.bookId, highlights: 1, notes: 1 },
  ]);
});

it('cuts the context of a passage between characters', () => {
  expect(contextAround('A quiet word.', 2, 7)).toEqual({ prefix: 'A ', suffix: ' word.' });
  // 𠮷 is two UTF-16 units: 64 units from either side of the passage end inside one.
  const text = '𠮷'.repeat(40) + 'a!b' + '𠮷'.repeat(40);
  const cut = '𠮷'.repeat((CONTEXT_MAX - 2) / 2);
  expect(contextAround(text, 81, 82)).toEqual({ prefix: cut + 'a', suffix: 'b' + cut });
  // Also when the passage itself was cut inside one.
  expect(contextAround('𠮷x𠮷', 1, 4)).toEqual({ prefix: '', suffix: '' });
});

/** Both browser backends keep to the rules of db/annotations.rs. */
describe.each([
  ['contract examples', () => void installMocks()],
  [
    'dev backend',
    () => {
      vi.stubGlobal('location', { search: '?few' });
      installDevBackend();
    },
  ],
])('notes in the browser: %s', (name, install) => {
  const bookId = name === 'dev backend' ? '1'.padStart(32, '0') : '9b1e47c2a0d35f8e6c7b2a1d0e9f8a7b';
  const add = (over: Partial<AnnotationAddArgs> = {}) =>
    annotationAdd({ ...example, bookId, ...over });
  const at = (startChar: number) => ({ ...example.anchor, startChar, endChar: startChar + 4 });
  beforeEach(install);

  it('adds, lists in the order of the text, and undoes a removal', async () => {
    const late = await add({ anchor: at(90), createdAt: 5 });
    const early = await add({ anchor: at(3), createdAt: undefined });
    expect(late.createdAt).toBe(5);
    expect(early.createdAt).toBe(early.updatedAt);
    expect(await annotationsList(bookId)).toMatchObject({
      annotations: [{ id: early.id }, { id: late.id }],
      books: [{ bookId }],
    });
    await annotationRemove(late.id);
    await expect(annotationRemove(late.id)).rejects.toMatchObject({
      code: 'ANNOTATION_NOT_FOUND',
      details: { id: late.id },
    });
    const back = await add({ anchor: at(90), createdAt: 5 });
    expect(back.id).not.toBe(late.id);
    await expect(annotationsList('f'.repeat(32))).rejects.toMatchObject({ code: 'BOOK_NOT_FOUND' });
  });

  it('refuses a stale change with the row as it is, and keeps the quote', async () => {
    const first = await add();
    const blue = await annotationUpdate(first, { color: 'blue', note: ' kept ' });
    expect(blue).toEqual({ ...first, color: 'blue', note: ' kept ', updatedAt: blue.updatedAt });
    expect(blue.updatedAt).toBeGreaterThan(first.updatedAt);
    await expect(annotationUpdate(first, { note: 'old draft' })).rejects.toMatchObject({
      code: 'ANNOTATION_CHANGED',
      details: { annotation: blue },
    });
    expect((await annotationUpdate(blue, { note: '  ' })).note).toBeNull();
    const quote = { quote: 'x' } as AnnotationPatch;
    await expect(annotationUpdate(blue, quote)).rejects.toMatchObject(invalid('patch'));
    await expect(annotationUpdate(blue, {})).rejects.toMatchObject(invalid('patch'));
  });

  it('replaces all or nothing', async () => {
    const [a, b, c] = [await add({ anchor: at(1) }), await add({ anchor: at(9) }), await add({ anchor: at(50) })];
    const args = (over: object = {}) => ({ ...example, bookId, anchor: at(4), ...over });
    const now = async () => (await annotationsList(bookId)).annotations;
    const refused = async (call: Promise<unknown>, error: object) => {
      await expect(call).rejects.toMatchObject(error);
      expect(await now()).toEqual([a, b, c]);
    };
    const stale = { id: b.id, updatedAt: b.updatedAt - 1 };
    const unknown = { id: '999', updatedAt: 1 };
    await refused(annotationsReplace([args()], [a, stale]), {
      code: 'ANNOTATION_CHANGED',
      details: { annotation: b },
    });
    await refused(annotationsReplace([args()], [a, unknown]), {
      code: 'ANNOTATION_NOT_FOUND',
      details: { id: '999' },
    });
    await refused(annotationsReplace([args()], [a, a]), { code: 'ANNOTATION_NOT_FOUND' });
    await refused(annotationsReplace([], [a]), invalid('add'));
    await refused(annotationsReplace([args(), args({ quote: ' ' })], [a]), invalid('quote'));
    await refused(annotationsReplace([args(), args({ color: 'red' })], [a]), invalid('color'));
    await refused(annotationsReplace([args(), args({ note: undefined })], [a]), invalid('note'));
    await refused(annotationsReplace([args(), args({ createdAt: 1.5 })], [a]), invalid('add'));
    await refused(annotationsReplace([args(), args({ bookId: 'f'.repeat(32) })], [a]), invalid('add'));
    await refused(annotationsReplace([args({ bookId: 'f'.repeat(32) })], [a]), { code: 'BOOK_NOT_FOUND' });
    await refused(annotationsReplace([args()], [{ ...a, updatedAt: 0.5 }]), { code: 'IPC_ERROR' });
    const [joined] = await annotationsReplace([args({ createdAt: 5 })], [a, b]);
    expect(joined).toMatchObject({ createdAt: 5, anchor: at(4) });
    expect(await now()).toEqual([joined, c]);
    const back = await annotationsReplace([args({ anchor: at(1) }), args({ anchor: at(9) })], [joined!]);
    expect(await now()).toEqual([...back, c]);
  });

  it('has the limits of the app', async () => {
    const reject = async (over: object, field: string) =>
      expect(add(over)).rejects.toMatchObject(invalid(field));
    await reject({ quote: ' \n' }, 'quote');
    await reject({ quote: 'a'.repeat(QUOTE_MAX + 1) }, 'quote');
    await reject({ prefix: 'a'.repeat(65) }, 'prefix');
    await reject({ note: 'a'.repeat(NOTE_MAX + 1) }, 'note');
    await reject({ color: 'red' }, 'color');
    await reject({ anchor: { ...example.anchor, endChar: example.anchor.startChar } }, 'anchor');
    await reject({ anchor: { ...example.anchor, cfi: undefined, extra: 1 } }, 'anchor');
    expect((await annotationsCount([bookId])).length).toBe(0);
    for (const color of ANNOTATION_COLORS) await add({ color });
    expect(await annotationsCount([bookId, bookId])).toEqual([{ bookId, highlights: 4, notes: 0 }]);
  });

  describe('refuses what the app refuses', () => {
    const anchor = (over: object) => ({ anchor: { ...example.anchor, ...over } }) as Partial<AnnotationAddArgs>;
    const refused = async (call: Promise<unknown>, error: object) => expect(call).rejects.toMatchObject(error);
    const ipc = { code: 'IPC_ERROR' };

    it('half a surrogate pair, in any string of any command', async () => {
      const high = 'cut \ud83d';
      const low = '\ude00 cut';
      for (const half of [high, low]) {
        await refused(add({ prefix: half }), ipc);
        await refused(add({ quote: half }), ipc);
        await refused(add({ note: half }), ipc);
        await refused(add(anchor({ chapterTitle: half })), ipc);
        await refused(textExport('Notes.md', half), ipc);
        await refused(textExport(half, 'text'), ipc);
      }
      expect(await annotationsCount([bookId])).toEqual([]);
      const row = await add({ prefix: '\u{1f600}', note: '𠮷' });
      expect(row).toMatchObject({ prefix: '\u{1f600}', note: '𠮷' });
      await refused(annotationUpdate(row, { note: high }), ipc);
      expect((await annotationsList(bookId)).annotations).toEqual([row]);
    });

    it('a CFI of more than 4096 characters', async () => {
      await refused(add(anchor({ cfi: 'a'.repeat(4097) })), invalid('anchor'));
      expect((await add(anchor({ cfi: '𠮷'.repeat(4096) }))).anchor.cfi).toHaveLength(8192);
    });

    it('a section number over 32 bits', async () => {
      await refused(add(anchor({ sectionIndex: 2 ** 32 })), invalid('anchor'));
      expect((await add(anchor({ sectionIndex: 2 ** 32 - 1 }))).anchor.sectionIndex).toBe(2 ** 32 - 1);
    });

    it('anchor values that JSON drops or changes', async () => {
      await refused(add(anchor({ cfi: undefined })), invalid('anchor'));
      await refused(add(anchor({ progress: NaN })), invalid('anchor'));
      await refused(add(anchor({ chapterTitle: 5 })), invalid('anchor'));
    });

    it('a time that is not a whole number', async () => {
      await refused(add({ createdAt: 1.5 }), ipc);
      await refused(add({ createdAt: 2 ** 60 }), invalid('createdAt'));
      const row = await add();
      await refused(annotationUpdate({ ...row, updatedAt: row.updatedAt + 0.5 }, { note: 'x' }), ipc);
    });

    it('an empty or endless list of books to count', async () => {
      await refused(annotationsCount([]), invalid('bookIds'));
      await refused(annotationsCount(Array<string>(10_001).fill(bookId)), invalid('bookIds'));
      expect(await annotationsCount(Array<string>(10_000).fill(bookId))).toEqual([]);
    });

    it('ids that are not written as the app writes them', async () => {
      for (const id of ['007', '0', '-1', '+1', '1.0', ' 1', '', '9223372036854775808']) {
        await refused(annotationRemove(id), invalid('id'));
        await refused(annotationUpdate({ id, updatedAt: 1 }, { note: 'x' }), invalid('id'));
      }
      await refused(annotationRemove('9223372036854775807'), { code: 'ANNOTATION_NOT_FOUND' });
      for (const id of ['', 'F'.repeat(32), '1'.repeat(31)]) {
        await refused(add({ bookId: id }), invalid('bookId'));
        await refused(annotationsList(id), invalid('bookId'));
        await refused(annotationsCount([id]), invalid('bookId'));
      }
    });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { ANNOTATION_COLORS } from '@contract/types';
import type { AnnotationAddArgs, AnnotationPatch } from '@contract/types';
import addExample from '../../contract/examples/annotation_add.json';
import countExample from '../../contract/examples/annotations_count.json';
import listExample from '../../contract/examples/annotations_list.json';
import { NOTE_MAX, QUOTE_MAX } from './annotationLimits';
import {
  annotationAdd,
  annotationRemove,
  annotationsCount,
  annotationsList,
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
  await textExport('Emma.md', 'text');
  expect(spy.mock.calls).toEqual([
    ['annotations_list', { bookId: null }],
    ['annotation_update', { id: '7', expectedUpdatedAt: 12, patch: { note: null } }],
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
});

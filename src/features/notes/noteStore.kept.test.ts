/** No step loses words, whatever fails: the real note store on a backend that behaves like the app. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMocks } from '@tauri-apps/api/mocks';
import type { Annotation } from '@contract/types';
import { NOTE_MAX } from '../../ipc/annotationLimits';
import { installMocks } from '../../ipc/mocks';
import { noteEditor } from './noteEditor';
import { noteStore } from './noteStore';
import { addArgs, noteRow } from './testRows';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
const bookId = '9b1e47c2a0d35f8e6c7b2a1d0e9f8a7b';
/** `place`: another number for another passage. */
const args = (place: string, note: string | null) => ({ ...addArgs(noteRow(place)), bookId, note });
const stored = async () => (await noteStore.list(bookId)).annotations;
const notes = async () => (await stored()).map((a) => a.note);
const text = ({ quote, color, note, anchor, createdAt }: Annotation) => ({ quote, color, note, anchor, createdAt });
/** Commands the backend refuses from now on: name -> how many go through first. */
let failing: Record<string, number>;

beforeEach(() => {
  vi.stubGlobal('window', { crypto: globalThis.crypto });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  installMocks();
  noteStore.reset();
  noteEditor.discard();
  failing = {};
  const tauri = (
    window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a: unknown): Promise<unknown> } }
  ).__TAURI_INTERNALS__;
  const invoke = tauri.invoke;
  tauri.invoke = (command, a) =>
    command in failing && failing[command]!-- <= 0
      ? Promise.reject({ code: 'DB_ERROR', message: 'disk full' })
      : invoke(command, a);
});
afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

describe('highlights that are joined', () => {
  const two = async () => [
    await noteStore.add(args('1', 'first')),
    await noteStore.add(args('2', 'second')),
  ];
  it('stay as they are, with their ids, when anything of it fails', async () => {
    const olds = await two();
    failing = { annotation_remove: 1, annotation_add: 1, annotations_replace: 0 };
    await expect(noteStore.join(args('3', 'first\n\nsecond'), olds)).rejects.toBeTruthy();
    expect(await stored()).toEqual(olds);
  });
  it('come back as they were, or stay joined when that fails', async () => {
    const olds = await two();
    const joined = await noteStore.join(args('3', 'first\n\nsecond'), olds);
    expect(await notes()).toEqual(['first\n\nsecond']);
    failing = { annotation_remove: 0, annotation_add: 1, annotations_replace: 0 };
    await expect(noteStore.part(joined)).rejects.toBeTruthy();
    expect(await stored()).toEqual([joined.row]);
    failing = {};
    expect(await noteStore.part(joined)).toBe(true);
    expect((await stored()).map(text)).toEqual(olds.map(text));
  });
  it('come back also when one of them covered the others', async () => {
    const olds = await two();
    const joined = await noteStore.join(args('1', 'first\n\nsecond'), olds);
    await noteStore.part(joined);
    expect((await stored()).map(text)).toEqual(olds.map(text));
  });
  it('come back after the joined one was removed', async () => {
    const olds = await two();
    const joined = await noteStore.join(args('3', 'both'), olds);
    await noteStore.remove(joined.row);
    await noteStore.part(joined);
    expect(await notes()).toEqual(['first', 'second']);
  });
});

describe('a removed note', () => {
  it('comes back to a passage that was highlighted again', async () => {
    const gone = await noteStore.remove(await noteStore.add(args('1', 'mine')));
    await noteStore.add({ ...args('1', null), color: 'rose' });
    await noteStore.restore(gone);
    expect(await stored()).toMatchObject([{ note: 'mine', color: 'rose' }]);
    await noteStore.restore(gone);
    expect(await notes()).toEqual(['mine']);
  });
  it('comes back beside the words of a newer one', async () => {
    const gone = await noteStore.remove(await noteStore.add(args('1', 'old')));
    await noteStore.add(args('1', 'new'));
    await noteStore.restore(gone);
    expect(await notes()).toEqual(['old\n\nnew']);
  });
  it('gets its own highlight when both are too long for one', async () => {
    const [a, b] = ['a', 'b'].map((c) => c.repeat(NOTE_MAX - 5)) as [string, string];
    const gone = await noteStore.remove(await noteStore.add(args('1', a)));
    await noteStore.add(args('1', b));
    await noteStore.restore(gone);
    expect((await notes()).sort()).toEqual([a, b]);
  });
  it('is not written over by a note that was begun without it', async () => {
    const gone = await noteStore.remove(await noteStore.add(args('1', 'old')));
    await noteEditor.open({ add: args('1', null) });
    noteEditor.edit({ text: 'new' });
    await noteStore.restore(gone);
    expect(await noteEditor.save()).toBe(true);
    expect(await notes()).toEqual(['old\n\nnew']);
  });
});

it('a note that is asked for again goes on from what was typed', async () => {
  const row = await noteStore.add(args('1', 'Original'));
  await noteEditor.open({ row });
  noteEditor.edit({ text: 'Original A' });
  await noteEditor.open({ row });
  noteEditor.edit({ text: `${noteEditor.get()!.text} B` });
  await noteEditor.save();
  expect(await notes()).toEqual(['Original A B']);
});

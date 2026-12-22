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
const text = ({ quote, color, note, anchor, createdAt }: Annotation) => ({
  quote,
  color,
  note,
  anchor,
  createdAt,
});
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
    window as unknown as {
      __TAURI_INTERNALS__: { invoke(c: string, a: unknown): Promise<unknown> };
    }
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
  it('come back alone after the joined one was removed and brought back', async () => {
    const olds = await two();
    const joined = await noteStore.join(args('3', 'both'), olds);
    await noteStore.restore(await noteStore.remove(joined.row));
    expect(await noteStore.part(joined)).toBe(true);
    expect((await stored()).map(text)).toEqual(olds.map(text));
  });
  it('come back in one step onto a passage highlighted again, however often it is tried', async () => {
    const joined = await noteStore.join(args('3', 'first\n\nsecond'), await two());
    await noteStore.remove(joined.row);
    const again = await noteStore.add({ ...args('1', 'new'), color: 'rose' });
    failing = { annotations_replace: 0, annotation_add: 0 };
    for (let i = 0; i < 2; i++) {
      await expect(noteStore.part(joined)).rejects.toBeTruthy();
      expect(await stored()).toEqual([again]);
    }
    failing = {};
    for (let i = 0; i < 2; i++) {
      await noteStore.part(joined);
      expect(await stored()).toMatchObject([
        { note: 'first\n\nnew', color: 'rose' },
        { note: 'second' },
      ]);
    }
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

describe('a note that is typed while Undo brings one back', () => {
  /** The editor hears of what happens in the store only on fresh modules: reset() takes that away. */
  const fresh = async () => {
    vi.resetModules();
    const { noteEditor: editor } = await import('./noteEditor');
    const { noteStore: store } = await import('./noteStore');
    /** 'old' was removed; the passage has another highlight, and `typed` is in its editor. */
    const typing = async (note: string | null, typed: string) => {
      const gone = await store.remove(await store.add(args('1', 'old')));
      await editor.open({ row: await store.add(args('1', note)) });
      editor.edit({ text: typed });
      return gone;
    };
    const now = async () => (await store.list(bookId)).annotations.map((a) => a.note);
    return { editor, store, typing, now };
  };
  it('is saved beside it when Undo is still being written', async () => {
    const { editor, store, typing, now } = await fresh();
    const undo = store.restore(await typing(null, 'typed'));
    expect(await editor.save()).toBe(true);
    await undo;
    expect(await now()).toEqual(['old\n\ntyped']);
  });
  it('is beside it in the editor when it could not be saved, and saved so later', async () => {
    const { editor, store, typing, now } = await fresh();
    const gone = await typing(null, 'typed');
    failing = { annotation_update: 1 };
    void store.restore(gone);
    expect(await editor.save()).toBe(false);
    expect(editor.get()).toMatchObject({
      text: 'old\n\ntyped',
      row: { note: 'old' },
      saving: false,
    });
    failing = {};
    await editor.save();
    expect(await now()).toEqual(['old\n\ntyped']);
  });
  it('is not repeated when it goes on from the newer note', async () => {
    const { editor, store, typing, now } = await fresh();
    await store.restore(await typing('new', 'new plus'));
    expect(editor.get()!.text).toBe('old\n\nnew plus');
    await editor.save();
    expect(await now()).toEqual(['old\n\nnew plus']);
  });
  /** The highlight of the note in the editor is removed; `steps` in this order. */
  const removed = async (...steps: ('save' | 'undo')[]) => {
    const { editor, store, now } = await fresh();
    const row = await store.add(args('1', 'old'));
    await editor.open({ row });
    editor.edit({ text: 'old plus' });
    const gone = await store.remove(row);
    await Promise.all(steps.map((s) => (s === 'save' ? editor.save() : store.restore(gone))));
    return now();
  };
  it.each([[['save', 'undo'] as const], [['undo', 'save'] as const]])(
    'takes the place of the one it was made from: %s',
    async (steps) => expect(await removed(...steps)).toEqual(['old plus']),
  );
  it('gives the note back to a highlight that was saved without it', async () => {
    const { editor, store, now } = await fresh();
    const row = await store.add(args('1', 'old'));
    await editor.open({ row });
    editor.edit({ text: '' });
    const gone = await store.remove(row);
    await editor.save();
    expect(await now()).toEqual([null]);
    await store.restore(gone);
    expect(await now()).toEqual(['old']);
  });
});

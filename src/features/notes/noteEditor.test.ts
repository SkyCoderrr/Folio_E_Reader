import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTE_MAX } from '../../ipc/annotationLimits';
import { noteEditor } from './noteEditor';
import { addArgs, noteRow } from './testRows';

const { store, toast } = vi.hoisted(() => {
  const listeners: ((change: unknown) => void)[] = [];
  return {
    store: {
      listeners,
      add: vi.fn(),
      update: vi.fn(),
      join: vi.fn(),
      get: vi.fn(),
      subscribe: (fn: (change: unknown) => void) => listeners.push(fn),
    },
    toast: { error: vi.fn(), dismiss: vi.fn() },
  };
});
vi.mock('./noteStore', async (original) => ({
  ...(await original<object>()),
  noteStore: store,
  tellJoined: vi.fn(),
}));
vi.mock('sonner', () => ({ toast }));
const tell = (change: unknown) => store.listeners.forEach((fn) => fn([change]));
const add = addArgs(noteRow('1'));
const dbError = { code: 'DB_ERROR', message: '' };

beforeEach(() => {
  noteEditor.discard();
  vi.resetAllMocks();
  store.add.mockResolvedValue(noteRow('5'));
  store.update.mockResolvedValue(noteRow('1'));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('writing a note', () => {
  it('makes the highlight only when it is saved', async () => {
    await noteEditor.open({ add });
    expect(noteEditor.close()).toBe(true); // nothing was typed: as if it had not been asked for
    expect(store.add).not.toHaveBeenCalled();
    await noteEditor.open({ add });
    noteEditor.edit({ text: 'A thought\n' });
    noteEditor.edit({ color: 'blue' });
    await noteEditor.save();
    expect(store.add).toHaveBeenCalledWith({ ...add, color: 'blue', note: 'A thought' });
    expect(noteEditor.get()).toBeNull();
  });
  it('asks before typed words are dropped, and goes on when typing goes on', async () => {
    await noteEditor.open({ row: noteRow('1', { note: 'old' }) });
    noteEditor.edit({ text: 'new' });
    expect(noteEditor.close()).toBe(false);
    expect(noteEditor.get()).toMatchObject({ asking: true, text: 'new' });
    noteEditor.edit({ text: 'newer' });
    expect(noteEditor.get()!.asking).toBe(false);
    noteEditor.edit({ text: 'old' });
    expect(noteEditor.close()).toBe(true);
  });
  it('writes only what is different', async () => {
    await noteEditor.open({ row: noteRow('1', { note: 'old' }) });
    noteEditor.edit({ color: 'rose' });
    await noteEditor.save();
    expect(store.update).toHaveBeenCalledWith('1', { color: 'rose' }, { from: 'old' });
  });
  it('removes a note that was emptied, and keeps its highlight', async () => {
    await noteEditor.open({ row: noteRow('1', { note: 'old' }) });
    noteEditor.edit({ text: ' \n' });
    await noteEditor.save();
    expect(store.update).toHaveBeenCalledWith('1', { note: null }, { from: 'old' });
  });
  it('keeps the words when they could not be saved, and says so', async () => {
    store.add.mockRejectedValueOnce(dbError);
    await noteEditor.open({ add });
    noteEditor.edit({ text: 'Kept' });
    expect(await noteEditor.save()).toBe(false);
    expect(noteEditor.get()).toMatchObject({ text: 'Kept', saving: false });
    expect(noteEditor.get()!.problem).toBeTruthy();
    expect(await noteEditor.save()).toBe(true);
  });
  it('saves one note before another is opened, and does not open it when that fails', async () => {
    await noteEditor.open({ row: noteRow('1') });
    noteEditor.edit({ text: 'First' });
    store.update.mockRejectedValueOnce(dbError);
    await noteEditor.open({ row: noteRow('2') });
    expect(noteEditor.get()).toMatchObject({ text: 'First' });
    expect(toast.error).toHaveBeenCalledOnce();
    await noteEditor.open({ row: noteRow('2') });
    expect(store.update).toHaveBeenLastCalledWith('1', { note: 'First' }, { from: null });
    expect(noteEditor.get()!.row!.id).toBe('2');
  });
  it('goes on with what was typed when the same note is asked for again', async () => {
    const row = noteRow('1', { note: 'old' });
    await noteEditor.open({ row });
    noteEditor.edit({ text: 'old A' });
    const { id } = noteEditor.get()!;
    await noteEditor.open({ row });
    expect(noteEditor.get()).toMatchObject({ text: 'old A' });
    expect(noteEditor.get()!.id).not.toBe(id); // the card takes the keyboard again
    expect(store.update).not.toHaveBeenCalled();
  });
  it('opens the note as it was saved last, not as the one who asks has it', async () => {
    const row = noteRow('1', { note: 'old' });
    const saved = noteRow('1', { note: 'old A', updatedAt: 50 });
    await noteEditor.open({ row });
    noteEditor.edit({ text: 'old A' });
    let done!: (row: unknown) => void;
    store.update.mockReturnValueOnce(new Promise((resolve) => (done = resolve)));
    void noteEditor.save();
    const again = noteEditor.open({ row }); // while it is being written
    store.get.mockReturnValue(saved);
    done(saved);
    await again;
    expect(noteEditor.get()).toMatchObject({ text: 'old A', row: saved });
  });
  it('keeps a note that came back with Undo while another one is typed', async () => {
    await noteEditor.open({ row: noteRow('1') });
    tell({ kind: 'put', row: noteRow('1', { note: 'back' }) });
    expect(noteEditor.get()!.text).toBe('back');
    noteEditor.edit({ text: 'typed' });
    tell({ kind: 'put', row: noteRow('1', { note: 'and back' }) });
    expect(noteEditor.get()!.text).toBe('and back\n\ntyped');
  });
  it('saves once however often it is asked to', async () => {
    await noteEditor.open({ add });
    noteEditor.edit({ text: 'Once' });
    await Promise.all([noteEditor.save(), noteEditor.save(), noteEditor.leave()]);
    expect(store.add).toHaveBeenCalledOnce();
  });
  it('is saved when its book is left, not when another one is', async () => {
    await noteEditor.open({ add });
    noteEditor.edit({ text: 'Mine' });
    await noteEditor.leave('c'.repeat(32));
    expect(store.add).not.toHaveBeenCalled();
    await noteEditor.leave(add.bookId);
    expect(store.add).toHaveBeenCalledOnce();
  });
  it('outlives the highlight it was written for', async () => {
    const row = noteRow('1', { note: 'old' });
    await noteEditor.open({ row });
    noteEditor.edit({ text: 'new' });
    tell({ kind: 'gone', row });
    expect(noteEditor.get()).toMatchObject({ row: null, text: 'new' });
    await noteEditor.save();
    expect(store.add).toHaveBeenCalledWith({ ...add, note: 'new' }, { id: '1', note: 'old' });
  });
  it('belongs to its highlight again when Undo brings that back', async () => {
    const row = noteRow('1', { note: 'old' });
    await noteEditor.open({ row });
    noteEditor.edit({ text: 'new', color: 'blue' });
    tell({ kind: 'gone', row });
    tell({ kind: 'put', row: noteRow('7') }); // another one
    expect(noteEditor.get()!.row).toBeNull();
    tell({ kind: 'put', row: { ...row, id: '9' }, was: '1' });
    expect(noteEditor.get()).toMatchObject({ row: { id: '9' }, text: 'new', color: 'blue' });
    await noteEditor.save();
    expect(store.add).not.toHaveBeenCalled();
    expect(store.update).toHaveBeenCalledWith('9', { note: 'new', color: 'blue' }, { from: 'old' });
  });
  it('takes the place of the highlights that its passage runs over, once it is saved', async () => {
    store.join.mockResolvedValue({ row: noteRow('9'), gone: [] });
    const over = [noteRow('1', { note: 'old' })];
    await noteEditor.open({ add: { ...add, note: 'old' }, over });
    expect(noteEditor.close()).toBe(true); // nothing was typed
    await noteEditor.open({ add: { ...add, note: 'old' }, over });
    noteEditor.edit({ text: 'old and new' });
    await noteEditor.save();
    expect(store.join).toHaveBeenCalledWith({ ...add, note: 'old and new' }, over);
  });
  it('says how much too long a note is, and does not try to write it', async () => {
    await noteEditor.open({ add });
    noteEditor.edit({ text: 'x'.repeat(NOTE_MAX + 1) });
    expect(await noteEditor.save()).toBe(false);
    expect(noteEditor.get()!.problem).toBe('It is 1 character too long.');
    expect(store.add).not.toHaveBeenCalled();
  });
  it('closes with its highlight when nothing was changed', async () => {
    await noteEditor.open({ row: noteRow('1') });
    tell({ kind: 'gone', row: noteRow('1') });
    expect(noteEditor.get()).toBeNull();
  });
});
it('goes with its book when that is removed, with the message about it, and blocks no other', async () => {
  store.add.mockRejectedValue(dbError);
  await noteEditor.open({ add });
  expect(noteEditor.unsaved([add.bookId])).toBeNull(); // nothing was typed
  noteEditor.edit({ text: 'kept' });
  await noteEditor.leave(add.bookId);
  const { id } = toast.error.mock.lastCall![1] as { id: string };
  expect(noteEditor.unsaved(['other'])).toBeNull();
  expect(noteEditor.unsaved(['other', add.bookId])).toMatchObject({ text: 'kept' });
  noteEditor.forget(['other']);
  expect(noteEditor.get()).not.toBeNull();
  noteEditor.forget(['other', add.bookId]);
  expect(noteEditor.get()).toBeNull();
  expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(id);
  expect(await noteEditor.free()).toBe(true);
});

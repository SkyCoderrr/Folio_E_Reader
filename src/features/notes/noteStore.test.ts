import { beforeEach, describe, expect, it, vi } from 'vitest';
import { noteStore, removeWithUndo, type NoteChange } from './noteStore';
import { addArgs, noteRow } from './testRows';

const { ipc, toast } = vi.hoisted(() => ({
  ipc: {
    annotationAdd: vi.fn(),
    annotationUpdate: vi.fn(),
    annotationRemove: vi.fn(),
    annotationsReplace: vi.fn(),
    annotationsList: vi.fn(),
  },
  toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('../../ipc/commands', async (original) => ({ ...(await original<object>()), ...ipc }));
vi.mock('sonner', () => ({ toast }));

const news: NoteChange[] = [];
beforeEach(async () => {
  noteStore.reset();
  vi.resetAllMocks();
  vi.stubGlobal('requestAnimationFrame', vi.fn()); // no page here: nothing to focus
  news.length = 0;
  ipc.annotationsList.mockResolvedValue({
    annotations: [noteRow('1'), noteRow('2', { color: 'rose' })],
    books: [],
  });
  await noteStore.list(null);
  noteStore.subscribe((changes) => news.push(...changes));
});
const changed = (now: ReturnType<typeof noteRow>) => ({
  code: 'ANNOTATION_CHANGED',
  message: '',
  details: { annotation: now },
});

describe('writing highlights and notes', () => {
  it('starts with the colour of the newest highlight, and goes on with the one used last', () => {
    expect(noteStore.color()).toBe('rose');
    ipc.annotationUpdate.mockResolvedValue(noteRow('1', { color: 'blue' }));
    void noteStore.update('1', { color: 'blue' });
    expect(noteStore.color()).toBe('blue');
  });
  it('makes each change from the row the one before it returned', async () => {
    const first = noteRow('1', { color: 'green', updatedAt: 50 });
    ipc.annotationUpdate
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce({ ...first, note: 'x', updatedAt: 51 });
    await Promise.all([
      noteStore.update('1', { color: 'green' }),
      noteStore.update('1', { note: 'x' }),
    ]);
    expect(ipc.annotationUpdate.mock.calls[1]![0]).toBe(first);
  });
  it('moves many at once: one piece of news, and the ones that could not be written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const heard = vi.fn();
    noteStore.subscribe(heard);
    const anchor = { ...noteRow('1').anchor, sectionIndex: 7 };
    ipc.annotationUpdate
      .mockRejectedValueOnce({ code: 'DB_ERROR', message: '' })
      .mockResolvedValueOnce(noteRow('2', { anchor }));
    const moves = ['1', '2'].map((id) => ({ id, anchor }));
    expect([...(await noteStore.moveAll(moves, () => true))]).toEqual(['1']);
    expect(heard).toHaveBeenCalledExactlyOnceWith([{ kind: 'put', row: noteRow('2', { anchor }) }]);
    await noteStore.moveAll(moves, () => false);
    expect(ipc.annotationUpdate).toHaveBeenCalledTimes(2);
    expect(heard).toHaveBeenCalledOnce();
    // What comes after it is told at once again.
    ipc.annotationUpdate.mockResolvedValueOnce(noteRow('1', { color: 'blue' }));
    await noteStore.update('1', { color: 'blue' });
    expect(heard).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
  it('puts a colour on the newer row when another change came first', async () => {
    const newer = noteRow('1', {
      anchor: { ...noteRow('1').anchor, startChar: 99 },
      updatedAt: 60,
    });
    ipc.annotationUpdate
      .mockRejectedValueOnce(changed(newer))
      .mockResolvedValueOnce({ ...newer, color: 'green' });
    await noteStore.update('1', { color: 'green' });
    expect(ipc.annotationUpdate.mock.calls[1]![0]).toBe(newer);
  });
  it('never writes over a note that is not the one that was read', async () => {
    const newer = noteRow('1', { note: 'theirs', updatedAt: 60 });
    ipc.annotationUpdate.mockRejectedValueOnce(changed(newer));
    await expect(noteStore.update('1', { note: 'mine' })).rejects.toMatchObject({
      code: 'ANNOTATION_CHANGED',
    });
    expect(ipc.annotationUpdate).toHaveBeenCalledTimes(1);
    expect(news).toEqual([{ kind: 'put', row: newer }]);
  });
  it('takes a highlight that is gone already as removed', async () => {
    ipc.annotationRemove.mockRejectedValue({ code: 'ANNOTATION_NOT_FOUND', message: '' });
    await noteStore.remove(noteRow('1'));
    expect(news).toEqual([{ kind: 'gone', row: noteRow('1') }]);
  });
  it('gives everything back with Undo, and says which highlight it was', async () => {
    const row = noteRow('1', { note: 'kept' });
    ipc.annotationsList.mockResolvedValue({ annotations: [row], books: [] });
    await noteStore.list(null);
    ipc.annotationRemove.mockResolvedValue(null);
    await removeWithUndo(row);
    const [text, { action }] = toast.mock.calls[0] as [string, { action: { onClick(): void } }];
    expect(text).toBe('Highlight and note removed');
    ipc.annotationAdd.mockResolvedValue({ ...row, id: '9' });
    action.onClick();
    await noteStore.settled();
    expect(ipc.annotationAdd).toHaveBeenCalledWith({ ...addArgs(row), createdAt: row.createdAt });
    expect(news.at(-1)).toEqual({ kind: 'put', row: { ...row, id: '9' }, was: '1' });
  });
  it('gives back what was still being written when it was removed', async () => {
    const blue = noteRow('1', { color: 'blue', note: 'just typed', updatedAt: 50 });
    ipc.annotationUpdate.mockResolvedValue(blue);
    ipc.annotationRemove.mockResolvedValue(null);
    void noteStore.update('1', { color: 'blue', note: 'just typed' });
    await removeWithUndo(noteRow('1'));
    const [text, { action }] = toast.mock.calls[0] as [string, { action: { onClick(): void } }];
    expect(text).toBe('Highlight and note removed');
    ipc.annotationAdd.mockResolvedValue({ ...blue, id: '9' });
    action.onClick();
    await noteStore.settled();
    expect(ipc.annotationAdd).toHaveBeenCalledWith({ ...addArgs(blue), createdAt: 1 });
  });
  it('makes no second highlight on a passage: neither by adding it twice nor with Undo', async () => {
    const args = addArgs(noteRow('5'));
    ipc.annotationAdd.mockResolvedValue(noteRow('5'));
    ipc.annotationUpdate.mockResolvedValue(noteRow('5', { note: 'x' }));
    await Promise.all([noteStore.add(args), noteStore.add({ ...args, note: 'x' })]);
    expect(ipc.annotationAdd).toHaveBeenCalledOnce();
    expect(ipc.annotationUpdate).toHaveBeenCalledWith(noteRow('5'), { note: 'x' });
    expect(await noteStore.restore(noteRow('5', { id: '4' }))).toMatchObject({ id: '5' });
    expect(ipc.annotationAdd).toHaveBeenCalledOnce();
  });
  it('forgets the highlights of a book that was removed and added again', async () => {
    ipc.annotationsList.mockResolvedValue({ annotations: [], books: [] });
    await noteStore.list(noteRow('1').bookId);
    ipc.annotationAdd.mockResolvedValue(noteRow('7'));
    expect(await noteStore.add(addArgs(noteRow('1')))).toMatchObject({ id: '7' });
  });
  it('writes nothing when that is not wanted any more by the time its turn comes', async () => {
    ipc.annotationUpdate.mockResolvedValue(noteRow('1', { color: 'rose' }));
    void noteStore.update('1', { color: 'rose' });
    await noteStore.update(
      '1',
      { color: 'blue' },
      {
        when: (row) => row.color === 'amber',
      },
    );
    expect(ipc.annotationUpdate).toHaveBeenCalledOnce();
  });
  it('does not take joined highlights apart when their note was changed since', async () => {
    const row = noteRow('8', { note: 'both' });
    ipc.annotationsReplace.mockResolvedValue([row]);
    const joined = await noteStore.join(addArgs(row), [noteRow('1'), noteRow('2')]);
    expect(joined.gone.map((r) => r.id)).toEqual(['1', '2']);
    ipc.annotationUpdate.mockResolvedValue({ ...row, note: 'more' });
    await noteStore.update('8', { note: 'more' });
    expect(await noteStore.part(joined)).toBe(false);
    expect(ipc.annotationsReplace).toHaveBeenCalledOnce();
  });
  it('starts another try from the row that made joining fail', async () => {
    const newer = noteRow('2', { note: 'came since', updatedAt: 60 });
    ipc.annotationsReplace.mockRejectedValueOnce(changed(newer));
    const args = addArgs(noteRow('8', { note: 'mine' }));
    const over = [noteRow('1'), noteRow('2')];
    await expect(noteStore.join(args, over)).rejects.toMatchObject({ code: 'ANNOTATION_CHANGED' });
    ipc.annotationsReplace.mockResolvedValueOnce([noteRow('8')]);
    await noteStore.join(args, over);
    expect(ipc.annotationsReplace).toHaveBeenLastCalledWith(
      [{ ...args, note: 'mine\n\ncame since' }],
      [noteRow('1'), newer],
    );
  });
  it('offers another try when Undo fails: the note is nowhere else', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const row = noteRow('1', { note: 'kept' });
    ipc.annotationsList.mockResolvedValue({ annotations: [row], books: [] });
    await noteStore.list(null);
    ipc.annotationRemove.mockResolvedValue(null);
    await removeWithUndo(row);
    type Shown = [string, { action: { onClick(): void } }];
    ipc.annotationAdd.mockRejectedValueOnce({ code: 'DB_ERROR', message: '' });
    (toast.mock.calls[0] as Shown)[1].action.onClick();
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
    ipc.annotationAdd.mockResolvedValue({ ...row, id: '9' });
    (toast.error.mock.calls[0] as Shown)[1].action.onClick();
    await noteStore.settled();
    expect(news.at(-1)).toEqual({ kind: 'put', row: { ...row, id: '9' }, was: '1' });
  });
  it('says when it could not be removed, and leaves it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    ipc.annotationRemove.mockRejectedValue({ code: 'DB_ERROR', message: '' });
    await removeWithUndo(noteRow('1'));
    expect(news).toEqual([]);
    expect(toast.error).toHaveBeenCalledOnce();
  });
});

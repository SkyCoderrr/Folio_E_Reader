import { beforeEach, describe, expect, it, vi } from 'vitest';
import { noteStore, removeWithUndo, type NoteChange } from './noteStore';
import { noteRow } from './testRows';

const { ipc, toast } = vi.hoisted(() => ({
  ipc: {
    annotationAdd: vi.fn(),
    annotationUpdate: vi.fn(),
    annotationRemove: vi.fn(),
    annotationsList: vi.fn(),
  },
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock('../../ipc/commands', async (original) => ({ ...(await original<object>()), ...ipc }));
vi.mock('sonner', () => ({ toast }));

const news: NoteChange[] = [];
beforeEach(async () => {
  noteStore.reset();
  vi.resetAllMocks();
  news.length = 0;
  ipc.annotationsList.mockResolvedValue({
    annotations: [noteRow('1'), noteRow('2', { color: 'rose' })],
    books: [],
  });
  await noteStore.list(null);
  noteStore.subscribe((change) => news.push(change));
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
    ipc.annotationRemove.mockResolvedValue(null);
    await removeWithUndo(row);
    const [text, { action }] = toast.mock.calls[0] as [string, { action: { onClick(): void } }];
    expect(text).toBe('Highlight and note removed');
    ipc.annotationAdd.mockResolvedValue({ ...row, id: '9' });
    action.onClick();
    await noteStore.settled();
    const { id: _id, updatedAt: _at, ...own } = row;
    expect(ipc.annotationAdd).toHaveBeenCalledWith(own);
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

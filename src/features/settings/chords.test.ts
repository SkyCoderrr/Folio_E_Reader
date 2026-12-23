import { expect, it } from 'vitest';
import { ACTION_IDS, type ActionId } from '@contract/types';
import { DEFAULT_KEYMAP } from '../../engine/input/keymap';
import {
  chordFromEvent,
  findConflicts,
  formatChord,
  isReserved,
  normalizeChord,
  validateBossChord,
  type KeymapRow,
} from './chords';

const ev = (code: string, m: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', boolean>> = {}) => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...m,
});

it('builds chords from events in Windows order and ignores bare modifiers', () => {
  expect(chordFromEvent(ev('KeyB', { altKey: true, ctrlKey: true }))).toBe('Ctrl+Alt+B');
  expect(chordFromEvent(ev('Equal', { ctrlKey: true }))).toBe('Ctrl+Equal');
  expect(chordFromEvent(ev('Digit1', { shiftKey: true, ctrlKey: true }))).toBe('Ctrl+Shift+1');
  expect(chordFromEvent(ev('ControlLeft', { ctrlKey: true }))).toBeNull();
});

it('formats for display and normalizes order', () => {
  expect(formatChord('Ctrl+Equal')).toBe('Ctrl+=');
  expect(formatChord('PageDown')).toBe('PgDn');
  expect(normalizeChord('Shift+Ctrl+Space')).toBe('Ctrl+Shift+Space');
});

it('rejects reserved chords', () => {
  expect(isReserved('Alt+F4')).toBe(true);
  expect(isReserved('Alt+Tab')).toBe(true);
  expect(isReserved('Ctrl+Alt+Delete')).toBe(true);
  expect(isReserved('Win+L')).toBe(true);
  expect(isReserved('Ctrl+F4')).toBe(false);
});

it('applies the boss-key rule', () => {
  expect(validateBossChord('B')).toEqual({ ok: false, reason: 'needsModifier' });
  expect(validateBossChord('F5')).toEqual({ ok: false, reason: 'needsModifier' });
  expect(validateBossChord('Alt+F4')).toEqual({ ok: false, reason: 'reserved' });
  expect(validateBossChord('Ctrl+Alt+B').ok).toBe(true);
  expect(validateBossChord('Shift+A')).toEqual({ ok: false, reason: 'typesText' });
  expect(validateBossChord('Shift+F5').ok).toBe(true);
  expect(validateBossChord('Pause').ok).toBe(true);
  expect(validateBossChord('ScrollLock').ok).toBe(true);
  expect(validateBossChord('F13').ok).toBe(true);
  expect(validateBossChord('F24').ok).toBe(true);
  expect(validateBossChord('F25').ok).toBe(false);
});

const byDefault = () => ACTION_IDS.map((actionId) => ({ actionId, chords: DEFAULT_KEYMAP[actionId] ?? [] }));

it('finds no conflict between the default chords, across every contract action', () => {
  const rows = byDefault();
  for (const row of rows) {
    expect(row.chords, row.actionId).not.toHaveLength(0);
    for (const chord of row.chords) expect(findConflicts(rows, row.actionId, chord)).toEqual([]);
  }
  // Ctrl+F is Find in book in the reader and Search in the library.
  expect(DEFAULT_KEYMAP['search.open']).toEqual(DEFAULT_KEYMAP['library.search']);
  expect(findConflicts(rows, 'toc.toggle', 'Ctrl+F').map((r) => r.actionId)).toEqual(['search.open']);
  // An app-wide action works in both places, so it meets both.
  expect(findConflicts(rows, 'settings.open', 'Ctrl+F').map((r) => r.actionId).sort()).toEqual([
    'library.search',
    'search.open',
  ]);
});

it('detects conflicts only inside one scope', () => {
  const rows = [
    { actionId: 'page.next', chords: ['Space'] },
    { actionId: 'toc.toggle', chords: ['T'] },
    { actionId: 'autoscroll.pause', chords: ['Space'] },
  ] satisfies Pick<KeymapRow, 'actionId' | 'chords'>[];
  expect(findConflicts(rows, 'toc.toggle', 'Space').map((r) => r.actionId)).toEqual(['page.next']);
  expect(findConflicts(rows, 'autoscroll.pause', 'Space')).toEqual([]);
  expect(findConflicts(rows, 'toc.toggle', 'T')).toEqual([]);
});

it('Full screen works on every screen, so its shortcut meets those of the library too', () => {
  const rows = byDefault();
  const ids = (id: ActionId, chord: string) => findConflicts(rows, id, chord).map((r) => r.actionId);
  expect(ids('fullscreen.toggle', 'Ctrl+A')).toEqual(['library.selectAll']);
  expect(ids('fullscreen.toggle', 'T')).toEqual(['toc.toggle']);
  expect(ids('library.import', 'F11')).toEqual(['fullscreen.toggle']);
});

it('what leads back does so from every screen, so its shortcuts meet those of the library too', () => {
  const ids = (id: ActionId, chord: string) => findConflicts(byDefault(), id, chord).map((r) => r.actionId);
  expect(ids('library.import', 'Ctrl+W')).toEqual(['book.close']);
  expect(ids('library.import', 'Alt+ArrowLeft')).toEqual(['history.back']);
  expect(ids('book.close', 'Ctrl+1')).toEqual(['library.viewGrid']);
  expect(ids('history.back', 'Ctrl+A')).toEqual(['library.selectAll']);
  // The way forward is the book's alone, as everything else in it.
  expect(ids('library.import', 'Alt+ArrowRight')).toEqual([]);
  expect(ids('history.forward', 'Ctrl+1')).toEqual([]);
});

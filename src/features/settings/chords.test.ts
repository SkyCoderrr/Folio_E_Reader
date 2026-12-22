import { expect, it } from 'vitest';
import { ACTION_IDS } from '@contract/types';
import { DEFAULT_KEYMAP, actionScope, inScope } from '../../engine/input/keymap';
import {
  chordFromEvent,
  findConflicts,
  formatChord,
  isReserved,
  normalizeChord,
  validateBossChord,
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

it('finds no conflict between the default chords, across every contract action', () => {
  const rows = ACTION_IDS.map((actionId) => ({
    actionId,
    scope: actionScope(actionId),
    chords: DEFAULT_KEYMAP[actionId] ?? [],
  }));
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
    { actionId: 'page.next', scope: 'reader', chords: ['Space'] },
    { actionId: 'toc.toggle', scope: 'reader', chords: ['T'] },
    { actionId: 'autoscroll.pause', scope: 'reader.autoscroll', chords: ['Space'] },
  ];
  expect(findConflicts(rows, 'toc.toggle', 'Space').map((r) => r.actionId)).toEqual(['page.next']);
  expect(findConflicts(rows, 'autoscroll.pause', 'Space')).toEqual([]);
  expect(findConflicts(rows, 'toc.toggle', 'T')).toEqual([]);
});

it('Full screen works on every screen, so its shortcut meets those of the library too', () => {
  const rows = ACTION_IDS.map((actionId) => ({
    actionId,
    scope: actionScope(actionId),
    chords: DEFAULT_KEYMAP[actionId] ?? [],
  }));
  const ids = (id: string, chord: string) => findConflicts(rows, id, chord).map((r) => r.actionId);
  expect(ids('fullscreen.toggle', 'Ctrl+A')).toEqual(['library.selectAll']);
  expect(ids('fullscreen.toggle', 'T')).toEqual(['toc.toggle']);
  expect(ids('library.import', 'F11')).toEqual(['fullscreen.toggle']);
  // Only its conflicts are app-wide: a key pressed in the book reaches it through the reader.
  expect(inScope('fullscreen.toggle', 'reader')).toBe(true);
  expect(inScope('fullscreen.toggle', 'panel')).toBe(true);
  expect(inScope('fullscreen.toggle', 'app')).toBe(false);
});

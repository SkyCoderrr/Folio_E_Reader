import { beforeEach, describe, expect, it } from 'vitest';
import type { SurfacePress } from '../engine/input/pressArbiter';
import { overlays, type Overlay } from './overlayStore';

/** The things of the reader, as they register themselves. */
const things = {
  menu: { kind: 'modal' },
  goto: { kind: 'popover' },
  footnote: { kind: 'popover' },
  layout: { kind: 'popover', over: 'appearance', stays: true },
  fonts: { kind: 'popover', over: 'appearance', stays: true },
  bar: { kind: 'bar', passes: () => false },
  appearance: { kind: 'panel' },
  floating: { kind: 'panel' },
  docked: { kind: 'panel', kept: () => true },
  note: { kind: 'panel', kept: () => true },
  dialog: { kind: 'modal', close: undefined },
} satisfies Record<string, Omit<Overlay, 'id'>>;
type Name = keyof typeof things;

let closed: string[];
const open = (...names: Name[]) =>
  names.forEach((id) => overlays.open({ id, close: (by) => closed.push(`${id} ${by}`), ...things[id] }));
const left = () => overlays.snapshot().map((o) => o.id);
const press = (init: Partial<SurfacePress> = {}) =>
  overlays.press({ button: 0, shiftKey: false, touch: false, x: 0, y: 0, consumed: false, ...init });

beforeEach(() => {
  overlays.reset();
  closed = [];
});

describe('a press on the text', () => {
  it.each<[Name, 'press' | 'click' | false]>([
    ['menu', 'press'],
    ['goto', 'press'],
    ['footnote', 'press'],
    ['layout', 'press'],
    ['fonts', 'press'],
    ['appearance', 'press'],
    ['floating', 'press'],
    ['bar', 'click'],
  ])('closes: %s', (name, used) => {
    open(name);
    expect(press()).toBe(used);
    expect(left()).toEqual([]);
    expect(closed).toEqual([`${name} press`]);
  });
  it.each<[Name, 'press' | false]>([
    ['docked', false],
    ['note', false],
    ['dialog', 'press'], // it waits for an answer; the text behind it does nothing
  ])('leaves: %s', (name, used) => {
    open(name);
    expect(press()).toBe(used);
    expect(left()).toEqual([name]);
  });
  it('closes everything temporary at once, and nothing else', () => {
    open('docked', 'note', 'appearance', 'layout');
    expect(press()).toBe('press');
    expect(left()).toEqual(['docked', 'note']);
  });
  it('can close a bar and still go on', () => {
    overlays.open({ id: 'bar', kind: 'bar', close: () => {}, passes: (p) => p.shiftKey });
    expect(press({ shiftKey: true })).toBe(false);
    expect(left()).toEqual([]);
  });
});

describe('something that opens', () => {
  it.each<[Name, Name, Name[]]>([
    // open, then opens, left
    ['appearance', 'goto', ['goto']],
    ['appearance', 'floating', ['floating']],
    ['floating', 'appearance', ['appearance']],
    ['floating', 'goto', ['goto']],
    ['floating', 'layout', ['layout']],
    ['appearance', 'layout', ['appearance', 'layout']],
    ['appearance', 'fonts', ['appearance', 'fonts']],
    ['appearance', 'menu', ['appearance', 'menu']],
    ['appearance', 'docked', ['appearance', 'docked']],
    ['appearance', 'dialog', ['appearance', 'dialog']],
    ['appearance', 'bar', ['appearance', 'bar']],
    ['goto', 'layout', ['layout']],
    ['goto', 'docked', ['docked']],
    ['menu', 'goto', ['goto']],
    ['menu', 'dialog', ['dialog']],
    ['bar', 'menu', ['menu']],
    ['bar', 'appearance', ['appearance']],
    ['docked', 'goto', ['docked', 'goto']],
    ['docked', 'appearance', ['docked', 'appearance']],
    ['note', 'floating', ['note', 'floating']],
    ['dialog', 'menu', ['dialog', 'menu']],
  ])('%s, then %s', (first, second, rest) => {
    open(first, second);
    expect(left()).toEqual(rest);
    expect(closed).toEqual(rest.includes(first) ? [] : [`${first} opener`]);
  });
  it('the same again only comes on top', () => {
    open('docked', 'note', 'docked');
    expect(left()).toEqual(['note', 'docked']);
    expect(closed).toEqual([]);
  });
});

it('a book that moves takes along what was opened at a place, not what a setting is judged with', () => {
  open('appearance', 'layout');
  overlays.bookMoved();
  expect(left()).toEqual(['appearance', 'layout']);
  for (const name of ['menu', 'goto', 'footnote', 'bar'] as const) {
    overlays.reset();
    open('appearance', name);
    overlays.bookMoved();
    expect(left(), name).toEqual(name === 'goto' || name === 'footnote' ? [] : ['appearance']);
  }
});

it('what is there again by itself closes nothing and comes under what is open', () => {
  open('appearance', 'menu');
  overlays.restore({ id: 'back again', kind: 'panel', kept: () => true });
  expect(closed).toEqual([]);
  expect(left()).toEqual(['back again', 'appearance', 'menu']);
});

it('makeWay closes menus, popovers and the bar, and leaves the panels', () => {
  open('docked', 'appearance', 'layout');
  overlays.makeWay();
  expect(left()).toEqual(['docked', 'appearance']);
});

describe('Escape', () => {
  it('closes one thing with each press, from the top, the kept ones as well', () => {
    open('docked', 'appearance', 'fonts');
    expect([overlays.dismissTop(), overlays.dismissTop(), overlays.dismissTop(), overlays.dismissTop()]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(closed).toEqual(['fonts escape', 'appearance escape', 'docked escape']);
  });
  it('is spoken for while a dialog is on top, which closes itself', () => {
    open('appearance', 'dialog');
    expect(overlays.dismissTop()).toBe(true);
    expect(left()).toEqual(['appearance', 'dialog']);
  });
  it('can be asked for the temporary ones only', () => {
    open('docked');
    expect(overlays.dismissTop(true)).toBe(false);
    open('appearance');
    expect(overlays.dismissTop(true)).toBe(true);
    expect(left()).toEqual(['docked']);
  });
});

describe('under Settings', () => {
  it('the panels are out of reach and wait, and the rest goes', () => {
    open('docked', 'note', 'goto');
    overlays.cover(true);
    expect(closed).toEqual(['goto opener']);
    expect(overlays.dismissTop()).toBe(false);
    open('fonts'); // in Settings: it takes the place of nothing under it
    expect(left()).toEqual(['fonts']);
    expect(overlays.dismissTop()).toBe(true);
    overlays.cover(false);
    expect(left()).toEqual(['docked', 'note']);
    expect(closed).toEqual(['goto opener', 'fonts escape']);
  });
  it('a panel that finds room there, or loses it, is not on top of Settings', () => {
    open('appearance');
    overlays.cover(true);
    overlays.cover(true); // asked for again, by the tray
    open('docked');
    expect(overlays.any()).toBe(false);
    overlays.close('appearance');
    overlays.cover(false);
    expect(left()).toEqual(['docked']);
    expect(closed).toEqual([]);
  });
  it('two that cannot lie side by side any more do not come back together', () => {
    open('appearance');
    overlays.cover(true);
    open('floating');
    overlays.cover(false);
    expect(left()).toEqual(['floating']);
    expect(closed).toEqual(['appearance opener']);
  });
});

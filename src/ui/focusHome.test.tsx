// @vitest-environment jsdom
import { act, useRef, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { overlays, useOverlay } from '../state/overlayStore';
import { Dialog } from './Dialog';
import { useFocusReturn } from './focusHome';
import { Menu } from './Menu';
import { Popover } from './Popover';
import { useFocusHome } from './useFocusHome';

/** Every way in and out, with the real menus, popovers and dialogs. */
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  overlays.reset();
});
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const show = async (ui: ReactNode) => {
  await act(async () => root.render(ui));
  await settle();
};
const at = () => document.activeElement!;
const $ = (id: string) => document.getElementById(id)!;
const key = (k: string) =>
  act(async () => {
    const e = new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true });
    if (at().dispatchEvent(e) && k === 'Enter') (at() as HTMLElement).click(); // as the browser does
  });
const mouse = (el: Element) =>
  act(async () => {
    const send = (type: string) =>
      el.dispatchEvent(
        new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, {
          bubbles: true, cancelable: true, button: 0, detail: 1, pointerType: 'mouse',
        }),
      );
    send('pointerdown');
    if (send('mousedown')) (el.closest<HTMLElement>('button, [tabindex]') ?? (at() as HTMLElement | null))?.focus();
    for (const type of ['pointerup', 'mouseup', 'click']) send(type);
  });

function Screen({ reading, children }: { reading?: boolean; children?: ReactNode }) {
  const home = useRef<HTMLDivElement>(null);
  useFocusHome(() => home.current, reading);
  return (
    <main>
      <div ref={home} id="home" tabIndex={-1}>
        <button type="button">Try again</button>
      </div>
      {children}
    </main>
  );
}
function OpensDialog() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" id="opener" onClick={() => setOpen(true)} />
      <Dialog open={open} onOpenChange={setOpen} title="A dialog" actions={null}>
        <input />
      </Dialog>
    </>
  );
}
const kinds = {
  menu: <Menu trigger={<button type="button" id="opener" />} items={[{ label: 'One', onSelect: vi.fn() }]} />,
  popover: (
    <Popover label="A popover" trigger={<button type="button" id="opener" />}>
      <input />
    </Popover>
  ),
  dialog: <OpensDialog />,
};
describe.each(Object.keys(kinds) as (keyof typeof kinds)[])('a %s that Escape closes', (kind) => {
  const cases = [
    ['reader', 'key', 'opener'],
    ['reader', 'mouse', 'home'], // the text reads on
    ['library', 'key', 'opener'],
    ['library', 'mouse', 'opener'],
  ];
  it.each(cases)('in the %s, opened by %s: the focus goes to the %s', async (screen, by, to) => {
    await show(<Screen reading={screen === 'reader'}>{kinds[kind]}</Screen>);
    if (by === 'mouse') await mouse($('opener'));
    else {
      $('opener').focus();
      await key('Enter');
    }
    await settle();
    expect($('opener').contains(at()) || $('home').contains(at())).toBe(false);
    await key('Escape');
    await settle(300);
    expect(at()).toBe($(to)); // the text itself, never the control of a chapter that failed in it
  });
});

it('a command of a menu finds the focus where the menu had it from', async () => {
  const seen: Element[] = [];
  await show(
    <Screen reading>
      <Menu trigger={<button type="button" id="opener" />} items={[{ label: 'One', onSelect: () => seen.push(at()) }]} />
    </Screen>,
  );
  $('opener').focus();
  await key('Enter');
  await settle();
  await key('Enter');
  expect(seen).toEqual([$('opener')]);
});

function Panel({ open, takes = true }: { open: boolean; takes?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useOverlay('panel', 'panel', open, undefined, { holds: (el) => !!box.current?.contains(el), leavesFocus: !takes });
  return open ? <div ref={box}><input id="inside" /></div> : null;
}
describe('something closes', () => {
  const page = (open: boolean, takes?: boolean) => (
    <Screen reading>
      <button type="button" id="opener" />
      <section data-note-card=""><textarea id="note" /></section>
      <Panel open={open} takes={takes} />
    </Screen>
  );
  const pressed = () => window.dispatchEvent(new Event('pointerdown'));

  it('and leaves focus that has gone elsewhere where it is', async () => {
    await show(page(false));
    $('opener').focus();
    await key('a');
    await show(page(true));
    $('note').focus();
    await show(page(false));
    expect(at()).toBe($('note'));
  });
  const visit = async () => {
    pressed();
    $('opener').focus(); // as the browser does with the press
    await show(page(true));
    $('inside').focus();
  };
  it.each([['the mouse', pressed], ['Escape', () => window.dispatchEvent(new KeyboardEvent('keydown'))]])(
    'and the note that had the keyboard before the press on its button goes on, closed with %s',
    async (_, leave) => {
      await show(page(false));
      $('note').focus();
      await visit();
      leave();
      await show(page(false));
      expect(at()).toBe($('note'));
    },
  );
  it('and a note that was left for the text, or for another control, does not', async () => {
    await show(page(false));
    for (const left of [
      () => void window.dispatchEvent(new Event('reader-pointer-down')),
      () => ($('opener').focus(), pressed()),
    ]) {
      $('note').focus();
      pressed();
      left();
      $('home').focus();
      await visit();
      pressed();
      await show(page(false));
      expect(at()).toBe($('home'));
    }
  });
  it('that never asked for the focus: the text has it, not what a key was last pressed on', async () => {
    await show(page(false));
    $('opener').focus();
    await key('a');
    await show(page(true, false));
    $('inside').focus();
    await show(page(false));
    expect(at()).toBe($('home'));
  });
  it('and its opener is gone: the screen has the focus', async () => {
    await show(page(false));
    $('opener').focus();
    await key('a');
    await show(page(true));
    $('inside').focus();
    $('opener').remove();
    await act(async () => overlays.close('panel'));
    expect(at()).toBe($('home'));
  });
});

it('a press on the text gives it the keyboard, also when what it closed never had it', async () => {
  await show(
    <Screen reading>
      <button type="button" id="opener" />
    </Screen>,
  );
  $('opener').focus();
  await key('a');
  overlays.open({ id: 'appearance', kind: 'panel', close: vi.fn(), holds: () => false, leavesFocus: true });
  expect(overlays.press({ button: 0, shiftKey: false, touch: false, x: 0, y: 0, consumed: false })).toBe('press');
  expect(at()).toBe($('home'));
});

describe('nobody has the focus', () => {
  it('a screen takes it when it comes, but not from a field', async () => {
    await show(<Screen />);
    expect(at()).toBe($('home'));
    await act(async () => root.render(null));
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    await show(<Screen />);
    expect(at()).toBe(field);
  });
  it('a control that goes with what it did, and a press on nothing', async () => {
    await show(<Screen><button type="button" id="clear" /></Screen>);
    $('clear').focus();
    await show(<Screen />);
    expect(at()).toBe($('home'));
    $('home').blur();
    window.dispatchEvent(new Event('pointerup'));
    await settle();
    expect(at()).toBe($('home'));
  });
  it('waits for what opens to take it', async () => {
    await show(<Screen />);
    act(() => overlays.open({ id: 'x', kind: 'modal' }));
    $('home').blur();
    await settle();
    expect(at()).toBe(document.body);
    act(() => overlays.close('x'));
    await settle();
    expect(at()).toBe($('home'));
  });
  it('the screen in front has it, and the one behind gets it back', async () => {
    const two = (settings: boolean) => (
      <>
        <div inert={settings}><Screen /></div>
        {settings && <Front />}
      </>
    );
    await show(two(false));
    await show(two(true));
    expect(at().id).toBe('front');
    await show(two(false));
    expect(at()).toBe($('home'));
  });
});
function Front() {
  const home = useRef<HTMLHeadingElement>(null);
  useFocusHome(() => home.current);
  return <h2 ref={home} id="front" tabIndex={-1} />;
}

it('a small control that disappears with the focus gives it to the screen before the next key', async () => {
  function Pill() {
    const ref = useRef<HTMLButtonElement>(null);
    useFocusReturn(ref);
    return <button ref={ref} type="button" id="pill" />;
  }
  await show(<Screen><Pill /></Screen>);
  $('pill').focus();
  act(() => root.render(<Screen />));
  expect(at()).toBe($('home'));
});

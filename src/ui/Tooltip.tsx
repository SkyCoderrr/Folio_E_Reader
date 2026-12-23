import { useEffect, useRef, useState, type ReactNode } from 'react';
import { overlays } from '../state/overlayStore';
import { currentTooltipDelay, noteTooltipClosed } from './tooltipTiming';
import styles from './Tooltip.module.css';

export interface TooltipProps {
  label: string;
  /** Shown beside the label, e.g. "T" or "Ctrl+W". */
  shortcut?: string;
  align?: 'start' | 'center' | 'end';
  /** Over the control, at the lower edge of the window. */
  above?: boolean;
  /** The control's own menu is open: it says more than the tooltip. */
  hidden?: boolean;
  children: ReactNode;
}
/** For the trigger of a menu or popover, which hides it while that is open. */
export type TriggerTooltip = Omit<TooltipProps, 'children' | 'hidden'>;

/** The last thing the reader did was to go to another control with Tab or an arrow. */
let moving = false;
let watching = false;
function watchKeys(): void {
  if (watching) return;
  watching = true;
  window.addEventListener('keydown', (e) => (moving = /^(Tab|Arrow.*)$/.test(e.key)), true);
  window.addEventListener('pointerdown', () => (moving = false), true);
}

/**
 * 500 ms delay, 125 ms fade, adjacent tooltips open instantly (PRD 6.6). It comes from a pointer that
 * rests on the control, or from going there with the keyboard; never with a focus that the app gives
 * back. Whatever the reader does next takes it away: a key, a press, scrolling, something that opens.
 */
export function Tooltip({ label, shortcut, align = 'center', above, hidden, children }: TooltipProps) {
  const wrap = useRef<HTMLSpanElement>(null);
  /** 'due': it comes after the delay. */
  const [state, setState] = useState<'off' | 'due' | 'open'>('off');
  const live = state !== 'off';
  const isOpen = useRef(false);
  const show = () => {
    if (!hidden) setState('due');
  };
  const hide = () => {
    if (isOpen.current) noteTooltipClosed();
    isOpen.current = false;
    setState('off');
  };
  useEffect(watchKeys, []);
  useEffect(() => {
    if (state !== 'due') return;
    const timer = window.setTimeout(() => {
      isOpen.current = true;
      setState('open');
    }, currentTooltipDelay());
    return () => window.clearTimeout(timer);
  }, [state]);
  useEffect(() => {
    if (!live) return;
    const events = ['keydown', 'pointerdown', 'wheel', 'scroll'];
    const next = (e: Event) => {
      // The book scrolls by itself; that does not move this control.
      if (e.type !== 'scroll' || (e.target as Node).contains(wrap.current)) hide();
    };
    events.forEach((type) => window.addEventListener(type, next, { capture: true, passive: true }));
    let count = overlays.snapshot().length;
    const stop = overlays.subscribe(() => {
      if (overlays.snapshot().length > count) hide();
      count = overlays.snapshot().length;
    });
    return () => {
      events.forEach((type) => window.removeEventListener(type, next, true));
      stop();
    };
  }, [live]);
  return (
    <span
      ref={wrap}
      className={styles.wrap}
      onPointerEnter={show}
      onPointerLeave={hide}
      onFocus={() => moving && show()}
      onBlur={hide}
    >
      {children}
      <span role="tooltip" className={styles.tip} data-open={state === 'open'} data-align={align} data-above={above}>
        {label}
        {shortcut ? <kbd className={styles.kbd}>{shortcut}</kbd> : null}
      </span>
    </span>
  );
}

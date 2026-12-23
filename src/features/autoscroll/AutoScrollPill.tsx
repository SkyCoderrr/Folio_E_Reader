import { useRef } from 'react';
import type { ActionId } from '@contract/types';
import { Minus, Pause, Play, Plus, X } from 'lucide-react';
import { Tooltip } from '../../ui/Tooltip';
import { useShortcuts } from '../../ui/useShortcut';
import { useFocusReturn } from '../reader/useFocusReturn';
import styles from './AutoScrollPill.module.css';

export interface AutoScrollPillProps {
  paused: boolean;
  /** Formatted by the caller, in the unit Settings uses, e.g. "40 px/s". */
  speedLabel: string;
  onAction: (action: ActionId) => void;
  /** The pointer or the focus is on the controls: they must not fade away under it. */
  onHold: (held: boolean) => void;
  focusHome: () => HTMLElement | null;
}

/** Auto-scroll state and controls (AS-03), for the mouse as well as the keys. */
export function AutoScrollPill({
  paused,
  speedLabel,
  onAction,
  onHold,
  focusHome,
}: AutoScrollPillProps) {
  const ref = useRef<HTMLDivElement>(null);
  const sc = useShortcuts();
  // Either one keeps the controls: after a click the focus is back in the text, but the pointer rests here.
  const held = useRef({ hovered: false, focused: false });
  const hold = (change: Partial<typeof held.current>) => {
    Object.assign(held.current, change);
    onHold(held.current.hovered || held.current.focused);
  };
  useFocusReturn(ref, focusHome);
  const button = (label: string, action: ActionId, key: ActionId, icon: React.ReactNode) => {
    const shortcut = sc(key);
    return (
      <Tooltip label={label} shortcut={shortcut}>
        <button
          type="button"
          className={styles.button}
          aria-label={label}
          onClick={() => onAction(action)}
        >
          {icon}
        </button>
      </Tooltip>
    );
  };
  return (
    <div
      ref={ref}
      className={styles.pill}
      role="group"
      aria-label="Auto-scroll controls"
      onPointerEnter={() => hold({ hovered: true })}
      onPointerLeave={() => hold({ hovered: false })}
      onFocus={() => hold({ focused: true })}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && hold({ focused: false })}
    >
      <span className={styles.status} role="status">
        <span className={styles.state}>{paused ? 'Paused' : 'Auto-scroll'}</span> <span className={styles.speed}>{speedLabel}</span>
      </span>
      {button(
        'Slower',
        'autoscroll.slower',
        'autoscroll.slower',
        <Minus size={16} strokeWidth={1.5} aria-hidden />,
      )}
      {button(
        paused ? 'Resume' : 'Pause',
        'autoscroll.pause',
        'autoscroll.pause',
        paused ? (
          <Play size={16} strokeWidth={1.5} aria-hidden />
        ) : (
          <Pause size={16} strokeWidth={1.5} aria-hidden />
        ),
      )}
      {button(
        'Faster',
        'autoscroll.faster',
        'autoscroll.faster',
        <Plus size={16} strokeWidth={1.5} aria-hidden />,
      )}
      {button(
        'Stop auto-scroll',
        'autoscroll.toggle',
        'autoscroll.toggle',
        <X size={16} strokeWidth={1.5} aria-hidden />,
      )}
    </div>
  );
}

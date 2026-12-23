import { useContext, useRef, type MouseEvent, type ReactNode } from 'react';
import { invoke } from '../ipc/commands';
import { CaptionButtons } from './CaptionButtons';
import { useFocusReturn } from './focusHome';
import { IconButton } from './IconButton';
import { PanelLeftCloseIcon, PanelLeftIcon } from './icons';
import { NO_DRAG_SELECTOR, dragAction } from './titleBarActions';
import { TitleBarModeContext } from './titleBarMode';
import { useShortcut } from './useShortcut';
import { useWindowState } from './useWindowState';
import styles from './TitleBar.module.css';
import './tokens.css';

export interface SidebarToggle {
  open: boolean;
  /** It shows something else than Contents: the button closes that, the shortcut would not. */
  other?: boolean;
  onToggle: () => void;
  /** Tooltip shortcut. Default "T". */
  shortcut?: string;
}

interface Props {
  /** Title slot (app name, or "Book - Chapter"). */
  title?: ReactNode;
  /** Slot right after the sidebar toggle, e.g. a "Library" back button. */
  leading?: ReactNode;
  /** Slot before the caption buttons, e.g. Aa / Layout / overflow. */
  actions?: ReactNode;
  /** Renders the sidebar toggle (PanelLeft, never a hamburger). Omit to hide it. */
  sidebar?: SidebarToggle;
  /** false while the bar is hidden: caption hit-testing is disabled. Default true. */
  captionActive?: boolean;
  /** Hide caption buttons. With the native title bar there are none anyway. Default true. */
  showCaptionButtons?: boolean;
  /** Close fallback / keyboard close. Default: app_quit. */
  onClose?: () => void;
}

const warn = (e: unknown) => console.warn('window command failed', e);

/** Frameless title bar: drag region, slots, caption buttons (PRD 6.8). */
export function TitleBar({
  title,
  leading,
  actions,
  sidebar,
  captionActive = true,
  showCaptionButtons = true,
  onClose,
}: Props) {
  const windowState = useWindowState();
  const fullscreen = windowState?.fullscreen ?? false;
  const native = useContext(TitleBarModeContext) === 'native';

  /** The last press was on the empty part of this bar. */
  const pressed = useRef(false);
  const onMouseDown = (e: MouseEvent<HTMLElement>) => {
    // React bubbles events from portals (menus, popovers) through the component tree, so a press on a
    // ⋯ menu item reaches this handler; starting a native drag there swallowed the click (t41u).
    if (!e.currentTarget.contains(e.target as Node)) return;
    const again = pressed.current;
    pressed.current = !(e.target as Element).closest(NO_DRAG_SELECTOR);
    if (!pressed.current) return;
    e.preventDefault(); // it moves the window: the focus stays where it is
    const action = dragAction(e, again);
    if (action === 'toggle-maximize') void invoke('window_toggle_maximize', {}).catch(warn);
    else if (action === 'drag') void invoke('window_start_drag', {}).catch(warn);
  };

  // The system menu, as on any title bar. Never the browser's page menu, except in a text field.
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    const target = e.target as Element;
    if (!e.currentTarget.contains(target) || target.closest('input, textarea')) return;
    e.preventDefault();
    if (native || fullscreen || target.closest(NO_DRAG_SELECTOR)) return;
    void invoke('window_show_system_menu', {}).catch(warn);
  };

  return (
    <header
      className={styles.bar}
      data-inactive={windowState?.focused === false || undefined}
      onMouseDown={onMouseDown}
      onContextMenu={onContextMenu}
    >
      {sidebar ? (
        <div className={styles.sidebar}>
          <IconButton
            label={sidebar.open && sidebar.other ? 'Close sidebar' : 'Contents'}
            action={sidebar.open && sidebar.other ? undefined : 'toc.toggle'}
            shortcut={sidebar.shortcut}
            align="start"
            aria-pressed={sidebar.open}
            onClick={sidebar.onToggle}
          >
            {sidebar.open ? <PanelLeftCloseIcon /> : <PanelLeftIcon />}
          </IconButton>
        </div>
      ) : null}
      {leading ? <div className={styles.leading}>{leading}</div> : null}
      <div className={styles.title}>{title}</div>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
      {fullscreen ? (
        // Also with the native title bar: Windows hides that one in full screen.
        <ExitFullscreen />
      ) : showCaptionButtons && !native ? (
        <CaptionButtons windowState={windowState} active={captionActive} onClose={onClose} />
      ) : null}
    </header>
  );
}

function ExitFullscreen() {
  const button = useRef<HTMLButtonElement>(null);
  const shortcut = useShortcut('fullscreen.toggle');
  useFocusReturn(button); // it goes with what it did
  return (
    <button
      ref={button}
      type="button"
      className={styles.exitFullscreen}
      onClick={() => void invoke('window_set_fullscreen', { fullscreen: false }).catch(warn)}
    >
      Exit full screen
      {shortcut ? <kbd className={styles.kbd}>{shortcut}</kbd> : null}
    </button>
  );
}

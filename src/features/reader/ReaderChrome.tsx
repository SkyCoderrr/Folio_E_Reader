import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { BookOpen } from 'lucide-react';
import { reportPress, SURFACE_PRESS, type SurfacePress } from '../../engine/input/pressArbiter';
import { overlays } from '../../state/overlayStore';
import { TitleBar, type SidebarToggle } from '../../ui/TitleBar';
import {
  HIDE_GRACE_MS,
  chromeWantsVisible,
  inRevealZone,
} from '../../ui/chromeReveal';
import { FocusHomeContext } from '../../ui/focusHome';
import { Menu, type MenuEntry } from '../../ui/Menu';
import { Popover } from '../../ui/Popover';
import { Segmented } from '../../ui/Segmented';
import { useShortcut } from '../../ui/useShortcut';
import { useThemeTokens, type ReadingColors } from '../../ui/useThemeTokens';
import { APPEARANCE } from '../appearance/panelMode';
import { TWO_PAGES_TURN, TWO_PAGES_TURN_ONE } from '../settings/layoutCopy';
import { focusLink, linkInUse, linksOnPage } from './pageLinks';
import { watchFrames } from './session/frameWatch';
import styles from './ReaderChrome.module.css';
import '../../ui/tokens.css';

export interface ReaderLayoutControl {
  pagesPerView: 1 | 2;
  onPagesPerViewChange: (pages: 1 | 2) => void;
  flow?: 'scroll' | 'paged';
  onFlowChange?: (flow: 'scroll' | 'paged') => void;
  effectivePagesPerView?: 1 | 2;
}

interface Props {
  /** Title slot of the top bar, e.g. "Book - Chapter". */
  title?: ReactNode;
  /** Slot after the sidebar toggle, e.g. a "Library" back button. */
  leading?: ReactNode;
  /** Slot before the caption buttons, e.g. Aa / Layout / overflow. */
  actions?: ReactNode;
  /** Sidebar toggle; pass only while the TOC sidebar is mounted. */
  sidebar?: SidebarToggle;
  /** "Layout" menu (One page | Two pages). Omit to hide it. */
  layout?: ReaderLayoutControl;
  /** The "More" menu: every reader command with its shortcut. Omit to hide it. */
  commands?: MenuEntry[];
  /** Minimal footer content (position, time left). Auto-hides with the bar. */
  footer?: ReactNode;
  /** t31u: text-only reading-progress readout (e.g. "6/24 · 37%"); shown while the chrome is hidden. */
  readout?: string | null;
  /** The reading theme; the whole interface follows it while the book is open. Default: Dark. */
  theme?: ReadingColors;
  /** Set true while one of the bar's menus/popovers is open: keeps the chrome visible. */
  menuOpen?: boolean;
  /** Pinned (H, owned by the key router): the chrome stays visible. */
  pinned?: boolean;
  /** Called when the chrome's visibility changes. */
  onVisibleChange?: (visible: boolean) => void;
  onClose?: () => void;
  /** The reader's text: whatever opens in the reader and is closed by the pointer returns focus here (G0). */
  focusHome?: () => HTMLElement | null;
  /** A press on the text or its margin was used up: it closed what was open (overlayStore). */
  onPressUsed?: (press: SurfacePress) => void;
  autoHideDelayMs?: number;
  /** The solid reading area. */
  children: ReactNode;
}

/**
 * The bottom edge reveals the chrome too, for the progress bar in the footer. Both edges are only
 * watched, never covered: links and words on the first and last line keep their clicks.
 */
const BOTTOM_ZONE_PX = 24;
const inEdgeZone = (y: number): boolean =>
  inRevealZone(y) || (y >= window.innerHeight - BOTTOM_ZONE_PX && y <= window.innerHeight);

/**
 * Reader layout frame. The reading area fills the window; the top bar and footer overlay it
 * (opacity only, they never reflow text) and auto-hide per PRD 6.8.
 */
export const ReaderChrome = memo(function ReaderChrome({
  title,
  leading,
  actions,
  sidebar,
  layout,
  commands,
  footer,
  readout,
  theme,
  menuOpen: menuOpenProp = false,
  pinned = false,
  onVisibleChange,
  onClose,
  focusHome,
  onPressUsed,
  children,
  autoHideDelayMs = HIDE_GRACE_MS,
}: Props) {
  const [pointerInZone, setPointerInZone] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [tabbing, setTabbing] = useState(false);
  const [lingering, setLingering] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const menuOpen = menuOpenProp || layoutOpen || commandsOpen;
  const readingRef = useRef<HTMLElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLElement>(null);
  const flowKey = useShortcut('layout.toggleFlow');
  const flowHint = useId();
  const twoPages = layout?.pagesPerView === 2;
  const turning = twoPages || layout?.flow === 'paged';
  const pagesKey = useShortcut('layout.togglePages');

  // RS-01.3: un-pinning (H) hides at once and stays hidden until the pointer re-enters the edge zone.
  const [prevPinned, setPrevPinned] = useState(pinned);
  const [prevZone, setPrevZone] = useState(pointerInZone);
  const [hideNow, setHideNow] = useState(false);
  if (pinned !== prevPinned) {
    setPrevPinned(pinned);
    setHideNow(!pinned);
  }
  if (pointerInZone !== prevZone) {
    setPrevZone(pointerInZone);
    if (pointerInZone) setHideNow(false);
  }
  const wants = !hideNow && chromeWantsVisible({ pinned, pointerInZone, hovering, menuOpen, focusWithin: focusWithin || tabbing });
  // Show immediately; after `wants` drops, linger for a short grace period before hiding.
  const [prevWants, setPrevWants] = useState(false);
  if (wants !== prevWants) {
    setPrevWants(wants);
    setLingering(wants ? false : true);
  }
  // Hiding takes the focus out of the bar with it; the text gets the keyboard, not the page body.
  useEffect(() => {
    if (!hideNow) return;
    const a = document.activeElement;
    if (topRef.current?.contains(a) || footRef.current?.contains(a)) focusHome?.()?.focus({ preventScroll: true });
  }, [hideNow, focusHome]);
  useEffect(() => {
    if (wants || !lingering) return;
    const t = window.setTimeout(() => setLingering(false), autoHideDelayMs);
    return () => window.clearTimeout(t);
  }, [wants, lingering, autoHideDelayMs]);
  const visible = wants || (lingering && !hideNow);

  useEffect(() => onVisibleChange?.(visible), [visible, onVisibleChange]);
  const visibleRef = useRef(visible);
  const usedRef = useRef(onPressUsed);
  useEffect(() => {
    visibleRef.current = visible;
    usedRef.current = onPressUsed;
  });

  // One report of a press for the page's margin and the book's frames (PressArbiter); the overlay
  // store says what it closes. A finger cannot see what a hidden bar has under it: its first tap at
  // an edge only brings the bar up, once it is over, and the next one off the edge lets it go.
  useEffect(() => {
    const main = readingRef.current;
    if (!main) return;
    const onDown = (e: PointerEvent) => {
      const surface = (e.target as Element | null)?.closest?.('[data-reading-surface]');
      if (surface) reportPress(e, surface, main);
    };
    const onPress = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.('[data-reading-surface]')) return;
      const press = (e as CustomEvent<SurfacePress>).detail;
      press.consumed = overlays.press(press);
      if (press.consumed) usedRef.current?.(press);
      else if (!press.touch) return;
      else if (!inEdgeZone(press.y)) setPointerInZone(false);
      else if (!visibleRef.current) {
        press.consumed = 'press';
        press.clicked = () => setPointerInZone(true);
      }
    };
    main.addEventListener('pointerdown', onDown, true);
    main.addEventListener(SURFACE_PRESS, onPress);
    return () => {
      main.removeEventListener('pointerdown', onDown, true);
      main.removeEventListener(SURFACE_PRESS, onPress);
    };
  }, []);

  // Pointer position over the host document and inside the book's own documents. A drag that selects
  // text at an edge is not a reach for the bar, and a finger there is a press (above).
  useEffect(() => {
    const onMove = (e: PointerEvent) => e.pointerType !== 'touch' && setPointerInZone(inEdgeZone(e.clientY));
    const onLeave = () => setPointerInZone(false);
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    const unwatch = watchFrames(readingRef.current!, (doc, frame) => {
      const inBook = (e: PointerEvent) =>
        e.pointerType !== 'touch' &&
        setPointerInZone(e.buttons === 0 && inEdgeZone(frame.getBoundingClientRect().top + e.clientY));
      const out = (e: PointerEvent) => e.pointerType !== 'touch' && !e.relatedTarget && setPointerInZone(false);
      doc.addEventListener('pointermove', inBook);
      doc.addEventListener('pointerout', out);
      return () => {
        doc.removeEventListener('pointermove', inBook);
        doc.removeEventListener('pointerout', out);
      };
    });
    return () => {
      unwatch();
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  // Hidden chrome is not focusable, so Tab could never reach it. Show it before the browser looks for
  // the next control (synchronously: the search follows the key event); focusWithin keeps it from there.
  // From the text itself Tab goes to the toolbar first, and on from there through the links on the page
  // shown; an open panel that is there to be used (`data-tab-first`) comes before both. Tab never moves
  // the page, so the browser, which goes to any link of the chapter, has no say in the text.
  useEffect(() => {
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || overlays.covering()) return;
      if (!visibleRef.current) {
        flushSync(() => {
          setHideNow(false);
          setTabbing(true);
        });
        window.setTimeout(() => setTabbing(false));
      }
      const a = document.activeElement;
      const text = focusHome?.();
      const last = [...(footRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]') ?? [])].at(-1);
      const inText = !a || a === document.body || !!text?.contains(a);
      if (!inText && (a !== last || e.shiftKey)) return;
      const links = text ? linksOnPage(text) : [];
      const link = text && linkInUse(text, links);
      const start = readingRef.current?.querySelector('[data-tab-first]') ?? topRef.current;
      const first = start?.querySelector<HTMLElement>('[data-tab-stop], button:not(:disabled)');
      let to: HTMLElement | null | undefined;
      if (e.shiftKey) to = links[link ? links.indexOf(link) - 1 : links.length - 1] ?? last;
      else to = link || !inText ? (links[link ? links.indexOf(link) + 1 : 0] ?? null) : first;
      // After the last link the browser goes on with what follows the text.
      if (to === null) return inText ? void text?.focus({ preventScroll: true }) : undefined;
      if (!to) return;
      e.preventDefault();
      if (links.includes(to)) focusLink(to);
      else {
        window.focus(); // the focus may be in a frame
        to.focus();
      }
    };
    window.addEventListener('keydown', onTab);
    return () => window.removeEventListener('keydown', onTab);
  }, [focusHome]);

  // Hover / focus keep the chrome up; shared by the bar and the footer. Focus is read from the DOM
  // (native focusin/focusout + contains): React's synthetic focus events bubble out of portaled
  // menus, and a popup that unmounts while focused never blurs, which left the bar stuck visible.
  useEffect(() => {
    const update = () => {
      const a = document.activeElement;
      setFocusWithin(!!a && a !== document.body && !!(topRef.current?.contains(a) || footRef.current?.contains(a)));
    };
    update();
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
    };
  }, []);
  const sensors = {
    onPointerEnter: () => setHovering(true),
    onPointerLeave: () => setHovering(false),
  };

  useThemeTokens(theme);

  const barActions =
    actions || layout || commands ? (
      <>
        {actions}
        {layout ? (
          <Popover
            label="Layout"
            open={layoutOpen}
            onOpenChange={setLayoutOpen}
            over={APPEARANCE}
            stays
            trigger={
              <button type="button" className={styles.textButton} aria-label="Layout" title="Layout">
                <span className={styles.wideLabel}>
                  Layout
                  <ChevronGlyph />
                </span>
                <BookOpen className={styles.narrowIcon} size={20} strokeWidth={1.5} aria-hidden />
              </button>
            }
          >
            <div className={styles.layoutPop}>
              {layout.onFlowChange && (
                <>
                  <div className={styles.layoutHead}>
                    <span>Reading flow</span>
                    {twoPages ? null : <kbd className={styles.kbd}>{flowKey}</kbd>}
                  </div>
                  <Segmented
                    label="Reading flow"
                    fill
                    value={turning ? 'paged' : 'scroll'}
                    disabled={twoPages}
                    describedBy={flowHint}
                    options={[
                      { value: 'scroll', label: 'Scroll' },
                      { value: 'paged', label: 'Paged' },
                    ]}
                    onChange={(v) => layout.onFlowChange?.(v === 'paged' ? 'paged' : 'scroll')}
                  />
                  <p id={flowHint} className={styles.layoutHint}>
                    {twoPages ? `${layout.effectivePagesPerView === 1 ? TWO_PAGES_TURN_ONE : TWO_PAGES_TURN} ` : null}
                    {turning ? 'Click the page margins to turn pages.' : 'The text runs as one continuous column.'}
                  </p>
                </>
              )}
              <div className={styles.layoutHead}>
                <span>Pages</span>
                <kbd className={styles.kbd}>{pagesKey}</kbd>
              </div>
              <Segmented
                label="Pages"
                fill
                value={layout.pagesPerView === 2 ? 'two' : 'one'}
                options={[
                  { value: 'one', label: 'One page' },
                  {
                    value: 'two',
                    label:
                      layout.pagesPerView === 2 && layout.effectivePagesPerView === 1
                        ? 'Two pages (window too narrow)'
                        : 'Two pages',
                  },
                ]}
                onChange={(v) => layout.onPagesPerViewChange(v === 'two' ? 2 : 1)}
              />
            </div>
          </Popover>
        ) : null}
        {commands ? (
          <Menu
            onOpenChange={setCommandsOpen}
            items={commands}
            trigger={
              <button type="button" className={styles.iconButton} aria-label="More">
                <MoreGlyph />
              </button>
            }
          />
        ) : null}
      </>
    ) : undefined;

  return (
    <FocusHomeContext value={focusHome}>
      <div className={styles.frame} data-pinned={pinned}>
        <main ref={readingRef} className={styles.reading}>{children}</main>

        <div className={styles.chrome} data-visible={visible}>
          <div ref={topRef} className={styles.top} data-over-text="" {...sensors}>
            <TitleBar
              title={title}
              leading={leading}
              actions={barActions}
              sidebar={sidebar}
              captionActive={visible}
              onClose={onClose}
            />
          </div>
          {readout ? (
            <div className={styles.readout} data-testid="footer-readout">
              {readout}
            </div>
          ) : null}
          {footer ? (
            <footer ref={footRef} className={styles.footer} data-over-text="" {...sensors}>
              {footer}
            </footer>
          ) : null}
        </div>
      </div>
    </FocusHomeContext>
  );
});

const ChevronGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={styles.chevron}>
    <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.25" />
  </svg>
);

const MoreGlyph = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
    <circle cx="5" cy="10" r="1.25" fill="currentColor" />
    <circle cx="10" cy="10" r="1.25" fill="currentColor" />
    <circle cx="15" cy="10" r="1.25" fill="currentColor" />
  </svg>
);

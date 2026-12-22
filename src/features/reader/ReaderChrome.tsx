import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { BookOpen } from 'lucide-react';
import { consumePress } from '../../engine/input/pressArbiter';
import { overlays } from '../../state/overlayStore';
import { TitleBar, type SidebarToggle } from '../../ui/TitleBar';
import {
  HIDE_GRACE_MS,
  REVEAL_ZONE_PX,
  chromeWantsVisible,
  inRevealZone,
} from '../../ui/chromeReveal';
import { Menu, type MenuEntry } from '../../ui/Menu';
import { Popover } from '../../ui/Popover';
import { Segmented } from '../../ui/Segmented';
import { useShortcut } from '../../ui/useShortcut';
import { TWO_PAGES_TURN, TWO_PAGES_TURN_ONE } from '../settings/layoutCopy';
import { chromeColors } from './ReaderChrome.colors';
import { watchFrames } from './session/frameWatch';
import styles from './ReaderChrome.module.css';
import '../../ui/tokens.css';

export interface ReaderTheme {
  /** Reading-surface background (any CSS colour). Default: Dark preset. */
  background: string;
  /** Reading text colour; functional chrome stays dark. Default: Dark preset. */
  text: string;
  /** Preset accent for the reading surface; bookmark marks inherit it from their own layer. */
  accent?: string;
}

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
  /** Reading surface + footer follow the preset; other chrome stays dark (UI-02, 2026-11-10). */
  theme?: ReaderTheme;
  /** Set true while one of the bar's menus/popovers is open: keeps the chrome visible. */
  menuOpen?: boolean;
  /** Pinned (H, owned by the key router): the chrome stays visible. */
  pinned?: boolean;
  /** Called when the chrome's visibility changes. */
  onVisibleChange?: (visible: boolean) => void;
  onClose?: () => void;
  /** The reader's text: a menu or popover of the bar closed by the pointer returns focus here (G0). */
  focusHome?: () => HTMLElement | null;
  /**
   * A press on the reading surface (an element marked `data-reading-surface`, or inside a book
   * iframe, which reports it as a `reader-pointer-down` event). Return true if it closed a panel:
   * the press is then consumed (no page turn, link or selection). The Layout popover always closes.
   */
  onSurfacePress?: () => boolean;
  /** The solid reading area. */
  autoHideDelayMs?: number;
  children: ReactNode;
}

/**
 * The bottom edge reveals the chrome too, for the progress bar in the footer. It is a sliver that is
 * only watched, never covered: links and words on the last line keep their clicks.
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
  onSurfacePress,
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
  // Pressing the reading surface closes an open popover/menu and any panel the owner reports
  // (t24u); such a press is consumed for its whole lifetime (#12, PressArbiter). What was open is
  // read from the overlay store when the press starts (Base UI's own close commits later). A press
  // inside a book iframe never reaches this document: the iframe reports it and consumes it there.
  const readingRef = useRef<HTMLElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLElement>(null);
  const pressRef = useRef(onSurfacePress);
  useEffect(() => {
    pressRef.current = onSurfacePress;
  });
  useEffect(() => {
    const main = readingRef.current;
    if (!main) return;
    const onSurface = (e: Event) => {
      const target = e.target as Element | null;
      if (!target?.closest?.('[data-reading-surface]')) return;
      const fromBook = e.type === 'reader-pointer-down';
      if (!fromBook && (e as PointerEvent).button !== 0) return;
      const popupOpen = overlays.has('modal');
      const closed = pressRef.current?.() ?? false;
      if (!popupOpen && !closed) return;
      setLayoutOpen(false);
      if (fromBook) (e as CustomEvent<{ consumed: boolean }>).detail.consumed = true;
      else consumePress(main); // page margin: no selection, no page turn
    };
    main.addEventListener('pointerdown', onSurface, true);
    main.addEventListener('reader-pointer-down', onSurface);
    return () => {
      main.removeEventListener('pointerdown', onSurface, true);
      main.removeEventListener('reader-pointer-down', onSurface);
    };
  }, []);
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

  // Pointer position over the host document and, for the bottom edge, inside the book's own
  // documents (the top strip below covers those). A drag that selects text down there is not a
  // reach for the bar.
  useEffect(() => {
    const onMove = (e: PointerEvent) => setPointerInZone(inEdgeZone(e.clientY));
    const onLeave = () => setPointerInZone(false);
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    const unwatch = watchFrames(readingRef.current!, (doc, frame) => {
      const inBook = (e: PointerEvent) =>
        setPointerInZone(e.buttons === 0 && inEdgeZone(frame.getBoundingClientRect().top + e.clientY));
      const out = (e: PointerEvent) => !e.relatedTarget && setPointerInZone(false);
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
  // From the text itself Tab goes to the toolbar first, and on from there through the links in the text;
  // an open panel that is there to be used (`data-tab-first`) comes before both.
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  });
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
      if (e.shiftKey || (a !== document.body && a !== focusHome?.())) return;
      const start = readingRef.current?.querySelector('[data-tab-first]') ?? topRef.current;
      const first = start?.querySelector<HTMLElement>('button:not(:disabled)');
      if (!first) return;
      e.preventDefault();
      first.focus();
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

  const style = useMemo(() => {
    if (!theme) return undefined;
    const vars: Record<string, string> = {
      '--reader-bg': theme.background,
      '--reader-fg': theme.text,
    };
    return vars as CSSProperties;
  }, [theme]);

  // Only the footer (inside the reading area) follows the preset; the rest of the chrome stays dark.
  const footerStyle = useMemo(() => {
    const c = theme ? chromeColors(theme.background, theme.text) : null;
    if (!c) return undefined;
    return {
      '--chrome-bg': c.bg,
      '--chrome-text-2': c.text2,
      '--chrome-border': c.border,
      ...(theme?.accent ? { '--chrome-accent': theme.accent } : {}),
    } as CSSProperties;
  }, [theme]);

  const barActions =
    actions || layout || commands ? (
      <>
        {actions}
        {layout ? (
          <Popover
            label="Layout"
            open={layoutOpen}
            onOpenChange={setLayoutOpen}
            focusHome={focusHome}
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
            focusHome={focusHome}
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
    <div className={styles.frame} style={style} data-pinned={pinned}>
      <main ref={readingRef} className={styles.reading}>{children}</main>

      {/* Reveal strip: pointer events inside iframes never reach window listeners. */}
      <div
        className={styles.revealStrip}
        style={{ height: REVEAL_ZONE_PX }}
        onPointerEnter={() => setPointerInZone(true)}
        onPointerLeave={() => setPointerInZone(false)}
        aria-hidden="true"
      />

      <div className={styles.chrome} data-visible={visible}>
        <div ref={topRef} className={styles.top} {...sensors}>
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
          <div className={styles.readout} style={footerStyle} data-testid="footer-readout">
            {readout}
          </div>
        ) : null}
        {footer ? (
          <footer ref={footRef} className={styles.footer} style={footerStyle} {...sensors}>
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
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

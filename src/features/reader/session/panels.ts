/**
 * The reader's own panels: the sidebar with its tabs, Appearance, "Go to" and the passage kept beside
 * the page. Here is what each of them is and where the focus goes with it; which of them closes when
 * another one opens, on a press on the text or on Escape is the overlay store's to decide.
 */
import type { TextPoint } from '../../../engine/search';
import { overlays } from '../../../state/overlayStore';
import { useSettings } from '../../../state/settingsStore';
import type { ReferenceShelf } from '../../passages/reference';
import { APPEARANCE } from '../../appearance/panelMode';
import { selectedOnPage } from '../../reader-parts/readerContext';
import { searchTerm } from '../../reader-parts/selectionMenu';
import { sidebarModeFor } from '../../toc/sidebarMode';
import type { ReaderSearch } from './readerSearch';

export type SidebarTab = 'contents' | 'bookmarks' | 'notes' | 'search';

export interface PanelsState {
  /**
   * `focus` changes when the keyboard opened it: focus then moves into the panel. `field` changes
   * when the search field is to take the cursor (0: it does not).
   */
  sidebar: { open: boolean; animate: boolean; tab: SidebarTab; focus: number; field: number };
  appearance: { open: boolean; byKey: boolean };
  /** The Go to popover (Ctrl+G, or a click on the percentage). */
  goto: boolean;
}
export const CLOSED: PanelsState = {
  sidebar: { open: false, animate: false, tab: 'contents', focus: 0, field: 0 },
  appearance: { open: false, byKey: false },
  goto: false,
};

/** The bars stay for as long as one of these is open: they lie over the text while it is read. */
export const keepsBars = ({ sidebar, appearance }: PanelsState): boolean => sidebar.open || appearance.open;

export interface PanelsHooks {
  state(): PanelsState;
  set(patch: Partial<PanelsState>): void;
  search: ReaderSearch;
  reference: ReferenceShelf;
  /** The book is far enough open for it. */
  ready(what: 'search' | 'goto'): boolean;
  stopMotion(): void;
}

const SIDEBAR = 'reader.sidebar';
const focused = () => document.activeElement as HTMLElement | null;
const inSidebar = (el: Element | null) => !!el?.closest('[data-reader-sidebar]');

export class ReaderPanels {
  readonly #host: HTMLElement;
  readonly #hooks: PanelsHooks;
  /** The tab beside the text that a search was opened over: it is only borrowed. */
  #under: SidebarTab | null = null;
  #fieldStamp = 0;
  /** Search or Go to, asked for before there was a text to use it on. The last request counts. */
  #asked: (() => void) | null = null;
  #width = window.innerWidth;

  /** `host`: the text, which has the keyboard when no panel wants it. */
  constructor(host: HTMLElement, hooks: PanelsHooks) {
    this.#host = host;
    this.#hooks = hooks;
  }
  dispose(): void {
    overlays.close(SIDEBAR);
    overlays.close(APPEARANCE);
  }

  /** Hands the keyboard back to the text. */
  focusText = (): void => this.#host.focus({ preventScroll: true });
  /** A place was chosen: the text has the reader's attention, unless they are writing a note. */
  #arrived(): void {
    if (!focused()?.closest('[data-note-card]')) this.focusText();
  }

  /** Now, or as soon as the text is there. Another panel that is asked for meanwhile comes instead. */
  onceReady(act: () => void): void {
    if (this.#hooks.ready('goto')) act();
    else this.#asked = act;
  }
  /** Escape, or Settings, before the text is there. True when something was waiting. */
  callOff(): boolean {
    const waiting = !!this.#asked;
    this.#asked = null;
    return waiting;
  }
  textReady(): void {
    const asked = this.#asked;
    this.#asked = null;
    if (!overlays.covering()) asked?.();
  }

  // ───────────── the sidebar ─────────────

  /** In a narrow window the sidebar floats over the text; from there on it pushes the text aside. */
  #floats(tab: SidebarTab = this.#hooks.state().sidebar.tab, width = window.innerWidth): boolean {
    return sidebarModeFor(width, tab === 'search' && !this.#hooks.state().appearance.open) === 'overlay';
  }
  /** Only a panel beside the text is remembered: one that floats is opened for a single use. */
  #remember(open: boolean): void {
    if (this.#floats('contents') || useSettings.getState().settings.ui.tocOpen === open) return;
    useSettings.getState().patch({ ui: { tocOpen: open } });
  }

  /** The one place where the sidebar changes: what is remembered, borrowed and marked goes with it. */
  #setSidebar(patch: Partial<PanelsState['sidebar']>, byItself = false): void {
    const { search } = this.#hooks;
    const before = this.#hooks.state().sidebar;
    const sidebar = { ...before, ...patch };
    const searched = before.open && before.tab === 'search';
    if (!sidebar.open || sidebar.tab !== 'search') this.#under = null;
    else if (before.open && !searched && !this.#floats(before.tab)) this.#under = before.tab;
    this.#hooks.set({ sidebar });
    if (sidebar.open)
      overlays[byItself ? 'restore' : 'open']({
        id: SIDEBAR,
        kind: 'panel',
        kept: () => !this.#floats(),
        close: (reason) => this.close(reason === 'escape'),
        holds: inSidebar,
        leavesFocus: !patch.focus && !patch.field,
      });
    else overlays.close(SIDEBAR);
    // A search is for a single use too: it changes nothing about the next book.
    if (sidebar.tab !== 'search') this.#remember(sidebar.open);
    if (sidebar.open && sidebar.tab === 'search') search.show(true);
    // The other tabs leave the match alone that F3 marked while the search was closed.
    else if (searched && !sidebar.open && this.#floats('search')) search.keepCurrent();
    else if (searched) search.show(false);
  }

  /** The book opens with the sidebar as it was left; one that would float is never opened by itself. */
  restore(): void {
    if (this.#hooks.state().sidebar.open || !useSettings.getState().settings.ui.tocOpen || this.#floats('contents')) return;
    const { tab } = this.#hooks.state().sidebar;
    this.#setSidebar({ open: true, animate: false, tab: tab === 'search' ? 'contents' : tab }, true);
  }
  /**
   * The window has another size. A sidebar that loses its own room folds away, unless the reader is
   * typing in it, and is back with the room: that it was there is still remembered.
   */
  resized = (): void => {
    const width = this.#width;
    this.#width = window.innerWidth;
    const { sidebar } = this.#hooks.state();
    if (!sidebar.open) return this.restore();
    if (!this.#floats() || this.#floats(sidebar.tab, width)) return;
    if (inSidebar(focused())) this.#setSidebar({}); // it lies over the text now, as if opened there
    else this.#setSidebar({ open: false, animate: false, field: 0 });
  };

  /** `toggle`: asked for again, the tab that is shown closes. */
  show = (tab: SidebarTab, byKey: boolean, toggle = false): void => {
    this.#asked = null;
    const { open, tab: shown, focus } = this.#hooks.state().sidebar;
    if (toggle && open && shown === tab) return this.close(byKey);
    this.#setSidebar({ open: true, tab, ...(open ? {} : { animate: !byKey }), ...(byKey ? { focus: focus + 1 } : {}) });
  };
  /** The sidebar button of the title bar: closes it whatever it shows. */
  toggle = (): void => {
    if (!this.#hooks.state().sidebar.open) return this.show('contents', false);
    this.#hide(false);
    this.#remember(false);
  };
  /** `byKey`: moving along the tabs with the arrows keeps the focus there. */
  setTab = (tab: SidebarTab, byKey = false): void =>
    this.#setSidebar({ tab, field: tab === 'search' && !byKey ? ++this.#fieldStamp : 0 });

  /**
   * Ctrl+F, the toolbar, or `text` from the context menu: the cursor goes to the search field.
   * `before`: only what comes before that place is searched (earlier mentions). A key pressed in the
   * text takes the words that are selected there, as the menu of the selection says.
   */
  openSearch = (byKey: boolean, text?: string, before?: TextPoint): void => {
    const { search, ready } = this.#hooks;
    if (!ready('search')) return;
    if (byKey && !inSidebar(focused())) text ??= searchTerm(selectedOnPage(this.#host)) ?? undefined;
    if (text !== undefined && before) search.searchEarlier(text, before);
    else if (text !== undefined) search.searchBook(text);
    this.#setSidebar({ open: true, tab: 'search', animate: !byKey, field: ++this.#fieldStamp });
  };
  /** The toolbar button. */
  toggleSearch = (): void => {
    const { open, tab } = this.#hooks.state().sidebar;
    if (open && tab === 'search') this.close(false);
    else this.openSearch(false);
  };

  /** Closes it, or gives it back to the tab that a search was opened over. */
  close = (byKey: boolean): void => {
    const under = this.#under;
    if (under && !this.#floats(under)) this.#leave({ tab: under, field: 0 });
    else this.#hide(byKey);
  };
  #hide(byKey: boolean): void {
    if (this.#hooks.state().sidebar.open) this.#leave({ open: false, animate: !byKey, field: 0 });
  }
  #leave(patch: Partial<PanelsState['sidebar']>): void {
    overlays.close(SIDEBAR); // the tab under a search stays, but the focus goes all the same
    this.#hooks.search.closed();
    this.#setSidebar(patch);
  }
  /** A row was used: a sidebar that lies over the text has done its job. */
  closeFloating(): void {
    if (!this.#hooks.state().sidebar.open || !this.#floats()) return;
    this.#hide(false);
    this.#arrived();
  }
  /** The focus is in the sidebar. */
  get focusInside(): boolean {
    return this.#hooks.state().sidebar.open && inSidebar(focused());
  }

  // ───────────── Appearance, Go to, the kept passage ─────────────

  toggleAppearance = (byKey: boolean): void => {
    this.#asked = null;
    if (this.#hooks.state().appearance.open) return this.closeAppearance(byKey);
    this.#hooks.set({ appearance: { open: true, byKey } });
    overlays.open({
      id: APPEARANCE,
      kind: 'panel',
      close: (reason) => this.closeAppearance(reason === 'escape'),
      holds: (el) => !!el.closest('[data-themes-root]'),
      leavesFocus: true,
    });
  };
  closeAppearance = (byKey = false): void => {
    overlays.close(APPEARANCE);
    if (!this.#hooks.state().appearance.open) return;
    this.#hooks.set({ appearance: { open: false, byKey } });
  };

  setGoto = (open: boolean): void => {
    if (open) {
      if (!this.#hooks.ready('goto')) return;
      this.#hooks.stopMotion();
    }
    this.#hooks.set({ goto: open });
  };
  /** A place was chosen in it. */
  leaveGoto = (): void => {
    overlays.makeWay();
    this.#arrived();
  };

  /** The passage kept beside the page, where it has to lie over the text. */
  openReference = (byKey = false): void => this.#hooks.reference.setOpen(true, byKey);
}

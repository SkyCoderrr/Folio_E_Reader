/**
 * Search in the open book, as far as the reading session is concerned: one controller for each scope
 * and book source (made when it is first needed), the highlights in the mounted sections, and what of
 * them shows when. The controller outlives the sidebar, so closing and opening it again brings the
 * same search back. Both scopes share the query and the text that was read for it.
 *
 *  - 'all': the Search tab is open. Every match is marked, the current one more strongly.
 *  - 'current': a sidebar that lay over the text was closed after a match was opened. Only that
 *    match stays marked, until Escape or until the reader has read past it.
 *  - 'none': the search was closed.
 */
import type { BookSource } from '../../../engine/book/BookSource';
import type { LoadEvent, RelocateReason } from '../../../engine/renderers/Renderer';
import { BookSearcher, clearSearchHits, paintSearchHits, type MarkColors, type SearchHit, type TextPoint } from '../../../engine/search';
import { EarlierController } from '../../search/earlierController';
import { SearchController, type BookSearch, type TextPosition } from '../../search/searchController';

export type SearchScope = 'book' | 'earlier';
type Shown = 'all' | 'current' | 'none';

export interface ReaderSearchHooks {
  /** Goes to a match: one jump, however many matches are stepped through. */
  open(hit: SearchHit): void;
  position(): TextPosition | null;
  sectionChars(): readonly number[] | null;
  /** The marks in the reading theme's colours. */
  colors(): MarkColors;
  /** A place as a fraction of the book; null while that is not known. */
  progressAt?(place: TextPoint): number | null;
  /** There is another controller now (or none). */
  changed(controller: BookSearch | null): void;
}

export class ReaderSearch {
  readonly #hooks: ReaderSearchHooks;
  #source: BookSource | null = null;
  #searcher: BookSearcher | null = null;
  readonly #made: { book?: SearchController; earlier?: EarlierController } = {};
  #scope: SearchScope = 'book';
  /** The one of the present scope. */
  #controller: BookSearch | null = null;
  #shown: Shown = 'none';
  /** The mounted section documents, and what is painted in each. */
  readonly #docs = new Map<number, { doc: Document; painted: string }>();

  constructor(hooks: ReaderSearchHooks) {
    this.#hooks = hooks;
  }

  /** Another text (a TXT split again): the same query is searched in it. */
  useSource(source: BookSource): void {
    const query = this.#controller?.getState().query;
    this.#drop();
    this.#source = source;
    if (query === undefined) return;
    this.#ensure();
    // Earlier than what? That is known once the page is there again (mounted).
    if (this.#scope === 'earlier') this.#made.earlier!.suspend(query);
    else this.setQuery(query);
  }

  /** The text is on the page (again). */
  mounted(): void {
    if (this.#scope === 'earlier') this.#made.earlier?.resume();
  }

  /** What comes before the page shown, or the whole book, for the words that are typed already. */
  setScope(scope: SearchScope): void {
    if (scope === this.#scope) return;
    const query = this.#controller?.getState().query ?? '';
    this.#switchTo(scope);
    if (scope === 'earlier') this.#made.earlier?.search(query);
    else this.setQuery(query);
  }

  /** The words at `before` in what comes before them. */
  searchEarlier(query: string, before: TextPoint): void {
    this.#switchTo('earlier');
    this.#made.earlier?.search(query, before);
  }
  /** The words anywhere. */
  searchBook(query: string): void {
    this.#switchTo('book');
    this.setQuery(query);
  }
  #switchTo(scope: SearchScope): void {
    if (scope !== this.#scope) {
      this.cancelStep();
      this.#scope = scope;
      this.#controller = null;
    }
    this.#ensure();
    this.paint();
  }

  setQuery(query: string): void {
    this.#ensure()?.setQuery(query);
  }

  /** The Search tab is on screen (or not): the marks come and go with it. */
  show(on: boolean): void {
    if (on) {
      this.#ensure();
      // Now, before the sidebar changes how the page is laid out.
      this.#earlier?.refresh();
    } else this.cancelStep();
    this.#paintAs(on ? 'all' : 'none');
  }

  /** A sidebar that lay over the text is gone: the match it led to can be seen now. */
  keepCurrent(): void {
    this.cancelStep();
    this.#paintAs(this.#controller?.getState().active ? 'current' : 'none');
  }

  /** To the next match (1) or the one before (-1), while the search can be seen. False when it cannot. */
  step(dir: 1 | -1): boolean {
    const search = this.#controller;
    if (this.#shown === 'none' || !search || search.getState().status === 'idle') return false;
    search.step(dir);
    return true;
  }

  /** The reader goes on by themselves: a step that still waits for its match must not move them. */
  cancelStep(): void {
    this.#controller?.cancelStep();
  }

  /** The reader goes to a place that is no match of the search. */
  leave(): void {
    this.cancelStep();
    this.#made.earlier?.leave();
  }

  /** The current match, while it is marked on the page shown. */
  marked(visible: (hit: SearchHit) => boolean): SearchHit | null {
    const hit = this.#shown === 'none' ? null : this.#controller?.getState().active;
    return hit && visible(hit) ? hit : null;
  }

  /** Escape: takes away the mark left by keepCurrent. False when there was none to be seen. */
  dismissMark(visible: (hit: SearchHit) => boolean): boolean {
    const hit = this.#shown === 'current' && this.#controller?.getState().active;
    if (!hit) return false;
    this.#paintAs('none');
    return visible(hit);
  }

  /**
   * The view has moved. Read on by hand, a match left marked has done its job once it is out of
   * sight; gone elsewhere, an open search before "this page" is made for the new one.
   */
  moved(reason: RelocateReason | 'measured', visible: (hit: SearchHit) => boolean): void {
    if (reason === 'scroll') {
      const hit = this.#shown === 'current' && this.#controller?.getState().active;
      if (hit && !visible(hit)) this.#paintAs('none');
    } else if (reason !== 'goto' && reason !== 'measured') return;
    this.#made.earlier?.moved(visible);
    if (reason === 'goto' && this.#shown === 'all') this.#earlier?.refresh();
  }
  /** The search for earlier mentions, while it is the one in use. */
  get #earlier(): EarlierController | undefined {
    return this.#scope === 'earlier' ? this.#made.earlier : undefined;
  }

  /** Every renderer 'load' event: marks belong to the document. */
  loaded({ index, doc }: LoadEvent): void {
    this.#docs.set(index, { doc, painted: '' });
    this.paint();
  }

  /** Brings the marks up to date in every mounted section. */
  paint = (): void => {
    const colors = this.#hooks.colors();
    const query = this.#controller?.getState().query;
    for (const [index, entry] of this.#docs) {
      if (!entry.doc.defaultView) {
        this.#docs.delete(index);
        continue;
      }
      const found = this.#shown === 'none' ? null : (this.#controller?.paintFor(index) ?? null);
      const spans = found && (this.#shown === 'all' ? found : { current: found.current, others: [] });
      const { current = null, others = [] } = spans ?? {};
      // A search reports many times a second; a section is painted again only for its own news.
      const painted =
        current || others.length
          ? [query, JSON.stringify(colors), current?.charOffset, others.length, others[0]?.charOffset, others.at(-1)?.charOffset].join('|')
          : '';
      if (painted === entry.painted) continue;
      entry.painted = painted;
      if (painted) paintSearchHits(entry.doc, { current, others, colors });
      else clearSearchHits(entry.doc);
    }
  };

  dispose(): void {
    this.#drop();
    this.#docs.clear();
  }

  #paintAs(shown: Shown): void {
    this.#shown = shown;
    this.paint();
  }

  #ensure(): BookSearch | null {
    const source = this.#source;
    if (this.#controller || !source) return this.#controller;
    const { open, position, sectionChars, progressAt } = this.#hooks;
    const searcher = (this.#searcher ??= new BookSearcher(source, { sectionChars }));
    const scope = this.#scope;
    let controller: BookSearch | undefined = this.#made[scope];
    if (!controller) {
      controller =
        scope === 'earlier'
          ? (this.#made.earlier = new EarlierController(searcher, { open, position, progressAt }))
          : (this.#made.book = new SearchController(source, { open, position, sectionChars, searcher }));
      const own = controller;
      own.subscribe(() => own === this.#controller && this.paint());
    }
    this.#controller = controller;
    this.#hooks.changed(controller);
    return controller;
  }

  #drop(): void {
    this.#source = null;
    this.#made.book?.dispose();
    this.#made.earlier?.dispose();
    this.#made.book = this.#made.earlier = undefined;
    this.#searcher = null;
    if (!this.#controller) return;
    this.#controller = null;
    this.paint();
    this.#hooks.changed(null);
  }
}

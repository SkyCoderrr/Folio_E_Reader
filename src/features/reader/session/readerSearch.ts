/**
 * Search in the open book, as far as the reading session is concerned: one controller for each scope
 * and book source (made when it is first needed), the highlights in the mounted sections, and what of
 * them shows when. The controller outlives the sidebar, so closing and opening it again brings the
 * same search back. Both scopes share the query and the text that was read for it.
 *
 *  - 'all': the Search tab is open. Every match is marked, the current one more strongly.
 *  - 'current': a sidebar that lay over the text was closed after a match was opened, or F3 went to
 *    one while the search was closed. Only that match is marked, until Escape or until the reader has
 *    read past it.
 *  - 'none': the search was closed.
 *
 * Earlier mentions is a question about one word: what comes before it is searched until that search
 * is closed or other words are typed. Then the scope is again the one the reader has chosen.
 */
import type { BookSource } from '../../../engine/book/BookSource';
import type { LoadEvent, RelocateReason } from '../../../engine/renderers/Renderer';
import { BookSearcher, clearSearchHits, foldQuery, lineAt, paintSearchHits, type MarkColors, type SearchHit, type TextPoint } from '../../../engine/search';
import { EarlierController } from '../../search/earlierController';
import { SearchController, type BookSearch, type TextPosition } from '../../search/searchController';
import type { Navigation } from './navigator';

export type SearchScope = 'book' | 'earlier';
type Shown = 'all' | 'current' | 'none';

export interface ReaderSearchHooks {
  /** Goes to a match: one jump, however many matches are stepped through. */
  open(hit: SearchHit): void;
  /** The reader asks for the next match, which may still have to be found. */
  begin(): Navigation;
  position(): TextPosition | null;
  sectionChars(): readonly number[] | null;
  /** The match can be read on the page shown. */
  visible(hit: SearchHit): boolean;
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
  /** The scope the reader has chosen. */
  #chosen: SearchScope = 'book';
  /** Earlier mentions were asked for; 'over': that search was closed, and only F3 still uses it. */
  #question: 'open' | 'over' | null = null;
  /** The match the reader was brought to, until they read on or go elsewhere. */
  #cameTo: SearchHit | null = null;
  /** The way to the next match, while that is looked for. */
  #step: Navigation | null = null;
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

  get #scope(): SearchScope {
    return this.#question ? 'earlier' : this.#chosen;
  }

  /** What comes before the page shown, or the whole book, for the words that are typed already. */
  setScope(scope: SearchScope): void {
    if (scope !== this.#scope) this.#startAgain(scope);
  }
  /** The words that are typed already, in the scope the reader has chosen. */
  #startAgain(chosen: SearchScope): void {
    const query = this.#controller?.getState().query ?? '';
    this.#switchTo(chosen);
    if (chosen === 'earlier') this.#made.earlier?.search(query);
    else this.setQuery(query);
  }

  /** The words at `before` in what comes before them. */
  searchEarlier(query: string, before: TextPoint): void {
    this.#switchTo(this.#chosen, 'open');
    this.#made.earlier?.search(query, before);
  }
  /** The words anywhere. */
  searchBook(query: string): void {
    this.#switchTo('book');
    this.setQuery(query);
  }
  #switchTo(chosen: SearchScope, question: 'open' | null = null): void {
    const before = this.#scope;
    this.#chosen = chosen;
    this.#question = question;
    if (this.#scope !== before) {
      this.#dropStep();
      this.#controller = null;
    }
    this.#ensure();
    this.paint();
  }

  setQuery(query: string): void {
    const now = this.#controller?.getState().query ?? '';
    if (this.#question && foldQuery(query) !== foldQuery(now)) this.#switchTo(this.#chosen);
    this.#ensure()?.setQuery(query);
  }

  /** The search was closed, not only left for another tab. */
  closed(): void {
    if (this.#question) this.#question = 'over';
  }

  /** The Search tab is on screen (or not): the marks come and go with it. */
  show(on: boolean): void {
    if (on) {
      this.#ensure();
      if (this.#question === 'over') this.#startAgain(this.#chosen);
      // Now, before the sidebar changes how the page is laid out.
      this.#earlier?.refresh();
    } else this.#dropStep();
    this.#paintAs(on ? 'all' : 'none');
  }

  /** A sidebar that lay over the text is gone: the match it led to can be seen now. */
  keepCurrent(): void {
    this.#dropStep();
    this.#paintAs(this.#controller?.getState().active ? 'current' : 'none');
  }

  /** The next (1) or previous (-1) match. Asked again before it is found: one further. */
  step(dir: 1 | -1): void {
    const { status, count } = this.#controller?.getState() ?? {};
    if (status !== 'searching' && !(status === 'done' && count)) return;
    if (!this.#step || this.#step.signal.aborted) this.#step = this.#hooks.begin();
    this.#controller!.step(dir, this.#step.signal);
  }
  /** The search is put away: a step that still waits for its match must not move the reader. */
  #dropStep(): void {
    this.#step?.callOff();
  }

  /** The reader goes to a place that is no match of the search. */
  leave(): void {
    this.#cameTo = null;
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
      this.#cameTo = null;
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

  /** The words at a place, to know it by in a list; '' when its section is not on screen. */
  lineAt({ sectionIndex, charOffset }: TextPoint): string {
    const doc = this.#docs.get(sectionIndex)?.doc;
    return doc?.defaultView ? lineAt(doc, charOffset) : '';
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
    const { position, sectionChars, progressAt } = this.#hooks;
    const isAt = (hit: SearchHit) => hit === this.#cameTo || this.#hooks.visible(hit);
    const open = (hit: SearchHit) => {
      this.#cameTo = hit;
      if (this.#shown === 'none') this.#paintAs('current');
      this.#hooks.open(hit);
    };
    const searcher = (this.#searcher ??= new BookSearcher(source, { sectionChars }));
    const scope = this.#scope;
    let controller: BookSearch | undefined = this.#made[scope];
    if (!controller) {
      controller =
        scope === 'earlier'
          ? (this.#made.earlier = new EarlierController(searcher, { open, position, isAt, progressAt }))
          : (this.#made.book = new SearchController(source, { open, position, isAt, sectionChars, searcher }));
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

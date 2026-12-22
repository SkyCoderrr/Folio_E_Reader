/**
 * Search in the open book, as far as the reading session is concerned: one SearchController per
 * book source (made when it is first needed), the highlights in the mounted sections, and what of
 * them shows when. The controller outlives the sidebar, so closing and opening it again brings the
 * same search back.
 *
 *  - 'all': the Search tab is open. Every match is marked, the current one more strongly.
 *  - 'current': a sidebar that lay over the text was closed after a match was opened. Only that
 *    match stays marked, until Escape or until the reader has read past it.
 *  - 'none': the search was closed.
 */
import type { BookSource } from '../../../engine/book/BookSource';
import type { LoadEvent } from '../../../engine/renderers/Renderer';
import { clearSearchHits, paintSearchHits, type MarkColors, type SearchHit } from '../../../engine/search';
import { SearchController, type TextPosition } from '../../search/searchController';

type Shown = 'all' | 'current' | 'none';

export interface ReaderSearchHooks {
  /** Goes to a match: one jump, however many matches are stepped through. */
  open(hit: SearchHit): void;
  position(): TextPosition | null;
  sectionChars(): readonly number[] | null;
  /** The marks in the reading theme's colours. */
  colors(): MarkColors;
  /** There is another controller now (or none). */
  changed(controller: SearchController | null): void;
}

export class ReaderSearch {
  readonly #hooks: ReaderSearchHooks;
  #source: BookSource | null = null;
  #controller: SearchController | null = null;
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
    this.setQuery(query);
  }

  setQuery(query: string): void {
    this.#ensure()?.setQuery(query);
  }

  /** The Search tab is on screen (or not): the marks come and go with it. */
  show(on: boolean): void {
    if (on) this.#ensure();
    else this.cancelStep();
    this.#paintAs(on ? 'all' : 'none');
  }

  /** A sidebar that lay over the text is gone: the match it led to can be seen now. */
  keepCurrent(): void {
    this.cancelStep();
    this.#paintAs(this.#controller?.getState().active ? 'current' : 'none');
  }

  /** The reader goes on by themselves: a step that still waits for its match must not move them. */
  cancelStep(): void {
    this.#controller?.cancelStep();
  }

  /** Escape: takes away the mark left by keepCurrent. False when there was none to be seen. */
  dismissMark(visible: (hit: SearchHit) => boolean): boolean {
    const hit = this.#shown === 'current' && this.#controller?.getState().active;
    if (!hit) return false;
    this.#paintAs('none');
    return visible(hit);
  }

  /** The reader moved: a match left marked has done its job once it is out of sight. */
  moved(visible: (hit: SearchHit) => boolean): void {
    const hit = this.#shown === 'current' && this.#controller?.getState().active;
    if (hit && !visible(hit)) this.#paintAs('none');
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
          ? [query, colors.current, current?.charOffset, others.length, others[0]?.charOffset, others.at(-1)?.charOffset].join('|')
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

  #ensure(): SearchController | null {
    if (this.#controller || !this.#source) return this.#controller;
    const controller = new SearchController(this.#source, {
      open: (hit) => this.#hooks.open(hit),
      position: () => this.#hooks.position(),
      sectionChars: () => this.#hooks.sectionChars(),
    });
    controller.subscribe(this.paint);
    this.#controller = controller;
    this.#hooks.changed(controller);
    return controller;
  }

  #drop(): void {
    this.#source = null;
    if (!this.#controller) return;
    this.#controller.dispose();
    this.#controller = null;
    this.paint();
    this.#hooks.changed(null);
  }
}

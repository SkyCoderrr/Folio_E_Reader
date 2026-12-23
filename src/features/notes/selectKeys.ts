/**
 * Selecting text without a mouse. Shift and an arrow selects the first word on the page. From there
 * the arrows alone take the selection from word to word and from line to line, Shift with them makes
 * it longer or shorter as everywhere, and Escape drops it. Nothing here moves the page: it stays
 * among the words that can be seen.
 */
import { eventChord } from '../../engine/input/keymap';
import { isForwardedEvent } from '../../engine/renderers/flow/eventForward';
import {
  offsetOfBoundary,
  sectionString,
  type SectionText,
} from '../../engine/renderers/flow/sectionText';
import { spanRange, type TextPoint } from '../../engine/search';
import { readingRuns } from '../../engine/search/sectionIndex';
import { pageBox } from './beside';

/** A section that is mounted. */
export interface KeySection {
  index: number;
  doc: Document;
  iframe: HTMLIFrameElement;
  text: SectionText;
}
export interface SelectKeysHooks {
  /** In the order of the book. */
  sections(): KeySection[];
  /** The first character on the page. */
  start(): TextPoint | null;
  /** The reader gave these keys another job. */
  taken(chord: string): boolean;
  /** The selection is about to be another one, or none. */
  onChange(): void;
}

interface Word {
  start: number;
  end: number;
}
interface Seen extends Word {
  section: KeySection;
  /** Its first box, in the app window. */
  box: { left: number; top: number; right: number; bottom: number };
}

/** The words of a section in reading order, without ruby readings, hidden text and note numbers. */
export function wordsOf(doc: Document, text: SectionText): Word[] {
  const raw = sectionString(text);
  const segmenter = new Intl.Segmenter(doc.documentElement.lang || undefined, {
    granularity: 'word',
  });
  const words: Word[] = [];
  let line = '';
  let at: number[] = [];
  const flush = () => {
    for (const { segment, index, isWordLike } of segmenter.segment(line))
      if (isWordLike) words.push({ start: at[index]!, end: at[index + segment.length - 1]! + 1 });
    line = '';
    at = [];
  };
  for (const run of readingRuns(doc, text)) {
    if (run.note) continue;
    if (run.gap) flush();
    line += raw.slice(run.start, run.end);
    for (let i = run.start; i < run.end; i++) at.push(i);
  }
  flush();
  return words;
}

type Direction = 'right' | 'left' | 'down' | 'up';
const ARROWS: Record<string, Direction> = {
  ArrowRight: 'right',
  ArrowLeft: 'left',
  ArrowDown: 'down',
  ArrowUp: 'up',
};

/** Listens on the reading surface: keys pressed in a page arrive there too (eventForward.ts). */
export function selectWithKeys(surface: HTMLElement, on: SelectKeysHooks): () => void {
  const words = new WeakMap<Document, Word[]>();
  const wordsIn = ({ doc, text }: KeySection) => {
    let list = words.get(doc);
    if (!list) words.set(doc, (list = wordsOf(doc, text)));
    return list;
  };
  /** The section with the selection that was begun here; the arrows are the reader's otherwise. */
  let own: Document | null = null;
  /** Where moving up and down keeps to. */
  let column: number | null = null;

  const boxOf = ({ doc, text, iframe }: KeySection, { start, end }: Word): Seen['box'] | null => {
    const range = spanRange(doc, text, { charOffset: start, length: end - start });
    const r = range && Array.from(range.getClientRects()).find((b) => b.width > 0 && b.height > 0);
    if (!r) return null;
    const { left, top } = iframe.getBoundingClientRect();
    return {
      left: left + r.left,
      top: top + r.top,
      right: left + r.right,
      bottom: top + r.bottom,
    };
  };
  const onPage = ({ box, section }: Seen) => {
    const page = pageBox(surface, section.iframe);
    const middle = (box.left + box.right) / 2;
    return (
      middle >= page.left &&
      middle <= page.right &&
      box.top >= page.top - 1 &&
      box.bottom <= page.bottom + 1
    );
  };
  /** The words from one on, forward or backward, over the ends of sections, as far as they have a box. */
  function* walk(section: KeySection, from: number, step: 1 | -1): Generator<Seen> {
    const all = on.sections();
    let k = all.findIndex((s) => s.doc === section.doc);
    for (let i = from; k >= 0 && k < all.length;) {
      const list = wordsIn(all[k]!);
      for (; i >= 0 && i < list.length; i += step) {
        const box = boxOf(all[k]!, list[i]!);
        if (box) yield { ...list[i]!, section: all[k]!, box };
      }
      k += step;
      if (all[k]) i = step > 0 ? 0 : wordsIn(all[k]!).length - 1;
    }
  }
  const selection = (doc: Document) => {
    const s = doc.defaultView && doc.getSelection();
    return s && !s.isCollapsed && s.rangeCount ? s : null;
  };
  const select = ({ section: { doc, text }, start, end }: Seen) => {
    const range = spanRange(doc, text, { charOffset: start, length: end - start })!;
    on.onChange();
    for (const other of on.sections())
      if (other.doc !== doc) selection(other.doc)?.removeAllRanges();
    doc.defaultView!.focus(); // the browser makes it longer and shorter from here
    doc
      .getSelection()!
      .setBaseAndExtent(
        range.startContainer,
        range.startOffset,
        range.endContainer,
        range.endOffset,
      );
    own = doc;
  };

  const begin = (): boolean => {
    const at = on.start();
    const section = at && on.sections().find((s) => s.index === at.sectionIndex);
    if (!section) return false;
    const from = wordsIn(section).findIndex((w) => w.end > at.charOffset);
    // The first line can be cut off at the edge; what comes far below it is on another page.
    let tries = 0;
    for (const word of walk(section, from < 0 ? wordsIn(section).length : from, 1)) {
      if (onPage(word)) {
        column = null;
        select(word);
        return true;
      }
      if (++tries > 200) break;
    }
    return false;
  };

  /** To the next word, or to the nearest one in the next line. */
  const move = (section: KeySection, range: Range, to: Direction): void => {
    const step = to === 'right' || to === 'down' ? 1 : -1;
    const list = wordsIn(section);
    const first = offsetOfBoundary(section.text, range.startContainer, range.startOffset);
    const last = offsetOfBoundary(section.text, range.endContainer, range.endOffset);
    // Of a longer selection, the word at the side it moves to.
    const at =
      step > 0 ? list.findLastIndex((w) => w.start < last) : list.findIndex((w) => w.end > first);
    if (at < 0) return;
    const here = next(walk(section, at, step));
    if (!here) return;
    let best: Seen | null = null;
    if (to === 'right' || to === 'left') {
      column = null;
      best = next(walk(section, at + step, step));
    } else {
      const x = (column ??= (here.box.left + here.box.right) / 2);
      const off = (w: Seen) =>
        Math.max(w.box.left - x, x - w.box.right, 0) ||
        Math.abs((w.box.left + w.box.right) / 2 - x) / 1e4;
      let line = here.box;
      let lines = 0;
      for (const word of walk(section, at + step, step)) {
        // Another line: at another height, or back at its other end (the next column).
        const b = word.box;
        const middle = (b.top + b.bottom) / 2;
        if (middle < line.top || middle > line.bottom || (b.left - line.left) * step < 0) {
          if (++lines > 1) break;
        }
        line = b;
        if (lines && onPage(word) && (!best || off(word) < off(best))) best = word;
      }
    }
    if (best && onPage(best)) select(best);
  };

  /** Ctrl+A selects the section, as it does after a click in it; in a page the browser does that. */
  const selectAll = () => {
    const at = on.start();
    const section = at && on.sections().find((s) => s.index === at.sectionIndex);
    if (!section) return;
    on.onChange();
    section.doc.defaultView!.focus();
    section.doc.getSelection()?.selectAllChildren(section.doc.body);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.metaKey) return;
    if (eventChord(e) === 'Ctrl+A' && !on.taken('Ctrl+A') && !isForwardedEvent(e)) {
      selectAll();
      return e.preventDefault();
    }
    const to = ARROWS[e.key];
    if (!to && e.key !== 'Escape') return;
    const done = () => {
      e.preventDefault();
      e.stopPropagation(); // the arrows turn pages otherwise
    };
    const section = on.sections().find((s) => {
      const range = selection(s.doc)?.getRangeAt(0);
      if (!range) return false;
      const page = pageBox(surface, s.iframe);
      const { left, top } = s.iframe.getBoundingClientRect();
      return Array.from(range.getClientRects()).some(
        (r) =>
          left + r.right > page.left &&
          left + r.left < page.right &&
          top + r.bottom > page.top &&
          top + r.top < page.bottom,
      );
    });
    const mine = !!section && section.doc === own;
    if (!to) {
      if (!mine || e.shiftKey || e.ctrlKey) return;
      on.onChange();
      selection(section.doc)?.removeAllRanges();
      own = null;
      done();
    } else if (!e.shiftKey) {
      if (!mine || e.ctrlKey) return;
      move(section, selection(section.doc)!.getRangeAt(0), to);
      done();
    } else if (section) {
      // In a page the browser does it.
      if (isForwardedEvent(e)) return;
      section.doc.defaultView!.focus();
      const forward = to === 'right' || to === 'down';
      const by = to === 'up' || to === 'down' ? 'line' : e.ctrlKey ? 'word' : 'character';
      selection(section.doc)!.modify('extend', forward ? 'forward' : 'backward', by);
      done();
    } else if (!on.taken(eventChord(e)) && begin()) done();
  };
  const press = () => (own = null);
  surface.addEventListener('keydown', onKey);
  surface.addEventListener('pointerdown', press, true);
  surface.addEventListener('reader-pointer-down', press); // in a page
  return () => {
    surface.removeEventListener('keydown', onKey);
    surface.removeEventListener('pointerdown', press, true);
    surface.removeEventListener('reader-pointer-down', press);
  };
}

const next = (words: Generator<Seen>): Seen | null => {
  const { done, value } = words.next();
  return done ? null : value;
};

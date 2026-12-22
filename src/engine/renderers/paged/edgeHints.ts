/**
 * A faint chevron in the margin the pointer is in, when a click there turns the page: the margins
 * look empty, so nothing else says that they work. It goes when the pointer rests or leaves, and
 * never shows for a turn that cannot happen (start and end of the book). It stands in the margin
 * itself; a margin narrower than the icon shows none, because it would cover the text.
 */
const IDLE_MS = 2000;
const SIZE_PX = 24;
const INSET_PX = 12;
const SVG_NS = 'http://www.w3.org/2000/svg';
/** lucide chevron-left / chevron-right */
const PATH = { '-1': 'm15 18-6-6 6-6', '1': 'm9 18 6-6-6-6' } as const;

export class EdgeHints {
  #els: Record<'-1' | '1', HTMLElement>;
  #timer = 0;
  #shown: -1 | 0 | 1 = 0;

  constructor(root: HTMLElement) {
    this.#els = { '-1': this.#make(-1), '1': this.#make(1) };
    root.append(this.#els['-1'], this.#els['1']);
  }

  #make(dir: 1 | -1): HTMLElement {
    const el = document.createElement('div');
    el.className = 'er-edge-hint';
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, {
      position: 'absolute',
      top: `calc(50% - ${SIZE_PX / 2}px)`,
      [dir < 0 ? 'left' : 'right']: `${INSET_PX}px`,
      width: `${SIZE_PX}px`,
      height: `${SIZE_PX}px`,
      opacity: '0',
      pointerEvents: 'none',
      transition: 'opacity 160ms ease-out',
    });
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '24', height: '24', fill: 'none', stroke: 'currentColor' }))
      svg.setAttribute(k, v);
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', PATH[`${dir}`]);
    svg.append(path);
    el.append(svg);
    return el;
  }

  get shown(): -1 | 0 | 1 {
    return this.#shown;
  }

  /** Faint, yet an icon that can be seen: CompiledStyle.notice.mark. */
  setColor(color: string): void {
    for (const el of Object.values(this.#els)) el.style.color = color;
  }

  /** `marginPx`: free space beside the text on that side. */
  show(dir: -1 | 0 | 1, marginPx = Infinity): void {
    window.clearTimeout(this.#timer);
    if (marginPx < SIZE_PX) dir = 0;
    if (dir !== 0) {
      const inset = Math.floor(Math.min(INSET_PX, (marginPx - SIZE_PX) / 2));
      this.#els[`${dir}`].style[dir < 0 ? 'left' : 'right'] = `${inset}px`;
    }
    this.#shown = dir;
    this.#els['-1'].style.opacity = dir === -1 ? '1' : '0';
    this.#els['1'].style.opacity = dir === 1 ? '1' : '0';
    if (dir !== 0) this.#timer = window.setTimeout(() => this.show(0), IDLE_MS);
  }

  destroy(): void {
    window.clearTimeout(this.#timer);
    for (const el of Object.values(this.#els)) el.remove();
  }
}

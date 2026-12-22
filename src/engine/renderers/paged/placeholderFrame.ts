/**
 * Stands in for a section that could not be loaded or rendered: a one-page document that says so
 * and offers to try again. It is a normal page of the strip, so paging, the neighbouring page in a
 * two-page view, TOC jumps and progress keep working around the broken section.
 *
 * It has no section text: positions, bookmarks and search must not see the message as the book's.
 */
import { SectionFrame, type FrameHooks } from '../flow/sectionFrame';
import type { SectionText } from '../flow/sectionText';
import type { CompiledStyle } from '../../style/types';

export const RETRY_ATTR = 'data-er-retry';

const NO_TEXT: SectionText = { nodes: [], starts: [], lengths: [], total: 0 };

/** Ids beat every rule of the reading style (compileStyle uses element selectors only). */
const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Chapter not available</title><style>
#er-missing {
  box-sizing: border-box; height: 100vh; padding: 0 16px; overflow: hidden;
  display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;
}
#er-missing p, #er-missing button {
  margin: 0 !important; text-indent: 0 !important; text-align: center !important; letter-spacing: 0 !important;
  font-family: 'Segoe UI Variable Text', 'Segoe UI', 'Microsoft YaHei UI', system-ui, sans-serif !important;
}
#er-missing #er-title { font-size: 18px !important; line-height: 24px !important; font-weight: 600 !important; }
#er-missing #er-help { max-width: 380px; margin-top: 8px !important; font-size: 14px !important; line-height: 20px !important; }
#er-missing button {
  height: 32px; margin-top: 20px !important; padding: 0 16px; font-size: 14px; line-height: 20px; font-weight: 400;
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent) !important; border-radius: 6px;
}
/* No fill: the label may have no contrast to spare on this page. Ids as in placeholderCss. */
#er-missing#er-missing#er-missing button:enabled:hover { border-color: color-mix(in srgb, currentColor 65%, transparent) !important; }
#er-missing#er-missing#er-missing button:enabled:active { border-color: currentColor !important; }
#er-missing button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
</style></head><body><div id="er-missing">
<p id="er-title">This chapter could not be displayed</p>
<p id="er-help">Its file may be missing from the book or damaged. Turn the page to keep reading, or try again.</p>
<button type="button" ${RETRY_ATTR}="">Try again</button>
</div></body></html>`;

/**
 * The reading style with the message in colours that are readable on any theme. The ids are repeated
 * to outweigh the reading style's own text colour.
 */
export const placeholderCss = ({ css, notice }: CompiledStyle): string => `${css}
${'#er-missing'.repeat(3)} :is(p, button) { color: ${notice.text} !important; }
${'#er-missing'.repeat(3)} :is(#er-help, button:disabled) { color: ${notice.quiet} !important; }
`;

export class PlaceholderFrame extends SectionFrame {
  #loading = false;

  constructor(index: number, hooks: FrameHooks) {
    super(index, {
      ...hooks,
      // Space and Enter press the focused button here instead of turning the page.
      onKey: (e) => {
        const onButton = !!(e.target as Element | null)?.closest?.('button');
        if (!(onButton && e.type === 'keydown' && (e.code === 'Space' || e.code === 'Enter'))) hooks.onKey(e);
      },
    });
  }

  async open(widthPx: number, baseCss: string, styleCss: string): Promise<void> {
    const url = URL.createObjectURL(new Blob([PAGE], { type: 'text/html' }));
    // Unlike a book page it holds a control, which Tab has to reach.
    this.iframe.tabIndex = 0;
    try {
      await this.load(url, widthPx, baseCss, styleCss);
    } finally {
      URL.revokeObjectURL(url);
    }
    this.setLoading(this.#loading);
  }

  /** The section is being loaded again behind this page. */
  setLoading(on: boolean): void {
    this.#loading = on;
    const button = this.doc?.querySelector<HTMLButtonElement>(`[${RETRY_ATTR}]`);
    if (!button) return;
    button.disabled = on;
    button.textContent = on ? 'Loading…' : 'Try again';
  }

  override text(): SectionText | null {
    return this.doc ? NO_TEXT : null;
  }
}

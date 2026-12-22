import { useLayoutEffect, useMemo } from 'react';
import { themeTokens } from './themeTokens';
import { windowFollowsTokens } from './windowBackground';

export interface ReadingColors {
  background: string;
  text: string;
  accent: string;
}

/** Marks the instant of a switch: style.css stops every transition while it is set. */
const SWITCHING = 'data-theme-switching';

/**
 * The interface wears the theme of the open book for as long as the caller is mounted. The tokens go
 * on the document element, because menus, dialogs, tooltips and toasts are portals on <body>. In a
 * layout effect: set and taken away in the same frame as the screen that needs them. The native window
 * parts follow (windowBackground.ts).
 */
export function useThemeTokens(theme: ReadingColors | undefined): void {
  const { background, text, accent } = theme ?? {};
  const tokens = useMemo(
    () => (background && text && accent ? themeTokens(background, text, accent) : null),
    [background, text, accent],
  );
  useLayoutEffect(() => {
    if (!tokens) return;
    atOnce((style) => Object.entries(tokens).forEach(([k, v]) => style.setProperty(k, v)));
    return () => atOnce((style) => Object.keys(tokens).forEach((k) => style.removeProperty(k)));
  }, [tokens]);
}

/** Without this, whatever has a colour transition would show the old theme for another moment. */
function atOnce(change: (style: CSSStyleDeclaration) => void): void {
  windowFollowsTokens();
  const root = document.documentElement;
  root.setAttribute(SWITCHING, '');
  change(root.style);
  void root.offsetHeight; // the new colours are in place before transitions run again
  root.removeAttribute(SWITCHING);
}

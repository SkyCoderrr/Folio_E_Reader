import { useMemo } from 'react';
import { toast } from 'sonner';
import { fontStack } from '../../engine/style/compileStyle';
import { invoke } from '../../ipc/commands';
import { useSettings } from '../../state/settingsStore';
import { useShortcuts } from '../../ui/useShortcut';
import { useReaderParts, type ReaderParts } from '../reader-parts/useReaderParts';
import type { ReaderSession } from './session/ReaderSession';

/** Notes, pictures, the context menu and links out of the book, wired to the open book. */
export function useBookParts(
  session: ReaderSession | null,
  bookmarked: boolean,
  focusHome: () => HTMLElement | null,
): ReaderParts {
  const style = useSettings((s) => s.effectiveStyle);
  const sc = useShortcuts();
  const { background, text, accent } = style.colors;
  const fontFamily = fontStack(style.font);
  const theme = useMemo(
    () => ({
      background,
      text,
      accent,
      fontFamily,
      fontSizePx: style.font.size,
      lineHeight: style.text.lineHeight,
    }),
    [background, text, accent, fontFamily, style.font.size, style.text.lineHeight],
  );
  return useReaderParts({
    theme,
    bookmarked,
    shortcuts: {
      search: sc('search.open'),
      bookmark: sc('bookmark.toggle'),
      contents: sc('toc.toggle'),
      appearance: sc('appearance.toggle'),
    },
    onNavigate: (href) => session?.navigate({ href }),
    onOpenUrl: (url) => invoke('open_external_url', { url }),
    onSearch: (selected) => session?.openSearch(false, selected),
    onToggleBookmark: () => session?.toggleBookmark(),
    onContents: () => session?.showSidebar('contents', false, true),
    onAppearance: () => session?.toggleAppearance(false),
    onCopyFailed: () => toast.error('The text could not be copied.', { id: 'copy' }),
    focusHome,
  });
}

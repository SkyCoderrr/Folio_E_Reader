import { useMemo } from 'react';
import { fontStack } from '../../engine/style/compileStyle';
import { invoke } from '../../ipc/commands';
import { useSettings } from '../../state/settingsStore';
import { useShortcuts } from '../../ui/useShortcut';
import { noteMenu } from '../notes/noteMenu';
import { copyFailed, passageActions } from '../passages/passageActions';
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
  const { text, accent } = style.colors;
  const fontFamily = fontStack(style.font);
  const theme = useMemo(
    () => ({
      text,
      accent,
      fontFamily,
      fontSizePx: style.font.size,
      lineHeight: style.text.lineHeight,
    }),
    [text, accent, fontFamily, style.font.size, style.text.lineHeight],
  );
  const passages = useMemo(() => passageActions(session), [session]);
  return useReaderParts({
    ...passages,
    theme,
    bookmarked,
    ...noteMenu(session, { highlight: sc('annotation.highlight'), note: sc('annotation.note') }),
    onText: (...at) => session?.notes.clicked(...at) ?? false,
    shortcuts: {
      search: sc('search.open'),
      bookmark: sc('bookmark.toggle'),
      contents: sc('toc.toggle'),
      appearance: sc('appearance.toggle'),
    },
    onNavigate: (href) => session?.navigate({ href }),
    onOpenUrl: (url) => invoke('open_external_url', { url }),
    onSearch: (selected) => session?.panels.openSearch(false, selected),
    onToggleBookmark: () => session?.toggleBookmark(),
    onContents: () => session?.panels.show('contents', false, true),
    onAppearance: () => session?.panels.toggleAppearance(false),
    onCopyFailed: copyFailed,
    focusHome,
  });
}

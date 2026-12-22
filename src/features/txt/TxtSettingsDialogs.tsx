import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { TxtBookPrefs, TxtPrefsPatch } from '@contract/types';
import { invoke } from '../../ipc/commands';
import { useSettings } from '../../state/settingsStore';
import { returnFocus } from '../../ui/returnFocus';
import { chapterPreviewDebouncer, prepareTxtPreferences, message } from './txtSettings';
import { EncodingDialog } from './EncodingDialog';
import { ChapterDetectionDialog, type ChapterPreview } from './ChapterDetectionDialog';

export type TxtSettingsTarget = { bookId: string; mode: 'encoding' | 'chapters' };
export function TxtSettingsDialogs({
  target,
  onClose,
  onApply,
}: {
  target: TxtSettingsTarget;
  onClose(): void;
  onApply?(patch: TxtPrefsPatch): Promise<void>;
}) {
  const [prefs, setPrefs] = useState<TxtBookPrefs>();
  const [preview, setPreview] = useState<ChapterPreview>({ state: 'idle' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const applying = useRef(false);
  const closed = useRef(false);
  const defaults = useSettings((state) => state.settings.txt);
  const debouncer = useRef<ReturnType<typeof chapterPreviewDebouncer> | null>(null);
  const { bookId, mode } = target;
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      returnFocus();
    };
  }, []);
  useEffect(() => {
    let disposed = false;
    const debounce = chapterPreviewDebouncer(bookId, setPreview);
    debouncer.current = debounce;
    // An empty patch changes nothing and answers with the preferences. book_open would answer too, but
    // it also marks the book as opened just now.
    void invoke('txt_prefs_set', { bookId, patch: {} })
      .then((loaded) => {
        if (disposed) return;
        setPrefs(loaded);
        if (mode === 'chapters') debounce.show(loaded);
      })
      .catch((reason: unknown) => {
        if (!disposed) setError(message(reason));
      });
    return () => {
      disposed = true;
      debounce.cancel();
    };
  }, [bookId, mode]);
  const apply = (patch: TxtPrefsPatch) => {
    if (applying.current) return;
    applying.current = true;
    setBusy(true);
    setError('');
    void (onApply ? onApply(patch) : prepareTxtPreferences(bookId, patch))
      // Closed while it ran: another dialog may be open by now, and there is no place for an error.
      .then(() => {
        if (!closed.current) onClose();
      })
      .catch((reason: unknown) => {
        if (!closed.current) return setError(message(reason));
        const what = mode === 'encoding' ? 'text encoding' : 'chapter detection';
        toast.error(`The ${what} was not changed`, { description: message(reason) });
      })
      .finally(() => {
        applying.current = false;
        setBusy(false);
      });
  };
  const onPreview = useCallback((value: Parameters<ReturnType<typeof chapterPreviewDebouncer>['edit']>[0]) => {
    setError('');
    debouncer.current?.edit(value);
  }, []);
  return mode === 'encoding' ? (
    <EncodingDialog
      prefs={prefs}
      error={error}
      busy={busy}
      onClose={onClose}
      onApply={(encoding) => apply({ encoding })}
    />
  ) : (
    <ChapterDetectionDialog
      value={prefs}
      defaults={defaults}
      preview={preview}
      error={error}
      busy={busy}
      onClose={onClose}
      onPreview={onPreview}
      onApply={apply}
    />
  );
}

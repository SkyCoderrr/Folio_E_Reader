import type { CaptionRects } from '@contract/types';
import { invoke, isAppError } from '../ipc/commands';
import { createLatestSender } from './captionRects';

/** Serialised window_set_caption_rects sender. Failures only cost the native overlay (Snap flyout). */
export function createCaptionLink() {
  const sender = createLatestSender(async (rects: CaptionRects | null) => {
    try {
      await invoke('window_set_caption_rects', { rects });
    } catch (e) {
      if (!(isAppError(e) && e.code === 'NOT_IMPLEMENTED'))
        console.warn('window_set_caption_rects failed', e);
    }
  });
  return { push: (rects: CaptionRects | null) => sender.push(rects) };
}

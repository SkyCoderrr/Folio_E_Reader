import { useEffect } from 'react';
import { create } from 'zustand';
import type { FontFamily } from '@contract/types';
import { invoke } from '../ipc/commands';

const cache = create<{ fonts: FontFamily[] | null; failed: boolean }>(() => ({
  fonts: null,
  failed: false,
}));
let requested = false;

function load() {
  requested = true;
  cache.setState({ failed: false });
  void invoke('fonts_list', {})
    .then((fonts) => cache.setState({ fonts }))
    .catch((error: unknown) => {
      console.warn(error);
      requested = false; // the next consumer, or Try again, asks once more
      cache.setState({ failed: true });
    });
}

/** Installed fonts, asked for once when idle and shared. `failed`: the list could not be read. */
export function useFonts(): { fonts: FontFamily[] | null; failed: boolean; retry: () => void } {
  const state = cache();
  useEffect(() => {
    if (requested) return;
    requested = true;
    if (typeof requestIdleCallback === 'function') requestIdleCallback(load);
    else setTimeout(load, 0);
  }, []);
  return { ...state, retry: load };
}

import type { CSSProperties } from 'react';
import { Toaster as Sonner } from 'sonner';

/** Sonner defaults for motion; every colour is a token, so a toast on screen follows the theme. */
export function Toaster() {
  return (
    <Sonner
      theme="dark" // its light and dark sets are all replaced below and in style.css
      position="bottom-center" // clear of the side panels and their controls
      toastOptions={{
        actionButtonStyle: { background: 'transparent', color: 'var(--accent-text)', fontWeight: 600 },
      }}
      style={
        {
          '--normal-bg': 'var(--surface-2)',
          '--normal-text': 'var(--text-1)',
          '--normal-border': 'var(--border-strong)',
          // The close button under the pointer. It overlaps the page, so its fill is opaque.
          '--normal-bg-hover': 'var(--surface-1)',
          '--normal-border-hover': 'var(--quiet-mark)',
          '--gray11': 'var(--text-2)', // the spinner of a running import
          fontFamily: 'var(--font-ui)',
        } as CSSProperties
      }
    />
  );
}

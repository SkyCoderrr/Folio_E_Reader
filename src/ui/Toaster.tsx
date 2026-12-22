import type { CSSProperties } from 'react';
import { Toaster as Sonner } from 'sonner';

/** Sonner defaults for motion; themed with tokens. */
export function Toaster() {
  return (
    <Sonner
      theme="dark"
      position="bottom-center" // clear of the side panels and their controls
      toastOptions={{
        actionButtonStyle: { background: 'transparent', color: 'var(--accent)', fontWeight: 600 },
      }}
      style={
        {
          '--normal-bg': 'var(--surface-2)',
          '--normal-text': 'var(--text-1)',
          '--normal-border': 'var(--border-strong)',
          fontFamily: 'var(--font-ui)',
        } as CSSProperties
      }
    />
  );
}

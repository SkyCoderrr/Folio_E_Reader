import { useEffect, type CSSProperties } from 'react';
import { Toaster as Sonner } from 'sonner';
import { giveKeyboard, nobodyHasFocus } from './focusHome';
import { onUndoKey } from './undoToast';

/**
 * Sonner defaults for motion; every colour is a token, so a toast on screen follows the theme. A
 * message goes with its button, so the button never keeps the keyboard: a mouse press leaves it where
 * it is, and after a key Sonner gives it back to where it came from, once the button lets go of it.
 */
export function Toaster() {
  useEffect(() => {
    window.addEventListener('keydown', onUndoKey);
    return () => window.removeEventListener('keydown', onUndoKey);
  }, []);
  return (
    <div
      data-over-text="" // in a book the wheel goes on moving the text under a message
      onMouseDown={(e) => {
        if ((e.target as Element).closest('button')) e.preventDefault();
      }}
      onClick={(e) => {
        const button = (e.target as Element).closest('button');
        if (!button || button !== document.activeElement) return;
        button.blur();
        if (nobodyHasFocus()) giveKeyboard();
      }}
    >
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
    </div>
  );
}

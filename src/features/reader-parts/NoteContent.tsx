import { createElement, Fragment, type ReactNode } from 'react';
import type { NoteNode } from './footnotes';
import styles from './parts.module.css';

/**
 * NoteNode tree to elements. Tags come from the allow-list in readNote; no attribute is copied.
 * Without `follow` a link is plain text.
 */
export function NoteContent({
  nodes,
  follow,
}: {
  nodes: readonly NoteNode[];
  follow?: (href: string) => void;
}) {
  return <>{render(nodes, follow)}</>;
}

function render(nodes: readonly NoteNode[], follow?: (href: string) => void): ReactNode {
  return nodes.map((n, i) => {
    if (typeof n === 'string') return <Fragment key={i}>{n}</Fragment>;
    const { tag, href, lang, dir } = n;
    const children = n.children.length ? render(n.children, follow) : undefined;
    if (tag === 'a' && !follow) return <Fragment key={i}>{children}</Fragment>;
    if (tag === 'a') {
      // No real href: the app window must never navigate to something a book says.
      return (
        <span
          key={i}
          role="link"
          tabIndex={0}
          className={styles.noteLink}
          onClick={() => follow?.(href ?? '')}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            follow?.(href ?? '');
          }}
        >
          {children}
        </span>
      );
    }
    return createElement(tag, { key: i, lang, dir }, children);
  });
}

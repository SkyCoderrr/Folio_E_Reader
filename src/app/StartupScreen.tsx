import { useEffect, useRef } from 'react';
import { TitleBar } from '../ui/TitleBar';
import { Button } from '../ui/kit';
import styles from './StartupScreen.module.css';

/** Before the settings are read: a window that can be moved and closed, and a way on if that fails. */
export function StartupScreen({
  problem,
  onRetry,
  onQuit,
}: {
  /** Why Folio did not start; empty while it is starting. */
  problem: string;
  onRetry(): void;
  onQuit(): void;
}) {
  const retry = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (problem) retry.current?.focus();
  }, [problem]);
  return (
    <div className={styles.screen}>
      <TitleBar title="Folio" onClose={onQuit} />
      {problem ? (
        <main className={styles.content} role="alert">
          <h1>Folio could not start</h1>
          <p>
            {problem} Your books and reading positions have not been changed. If trying again does not help, restart
            your computer and check that its disk is not full.
          </p>
          <div className={styles.actions}>
            <Button onClick={onQuit}>Quit</Button>
            <Button ref={retry} variant="primary" onClick={onRetry}>
              Try again
            </Button>
          </div>
        </main>
      ) : (
        <main className={styles.content} role="status">
          <p className={styles.loading}>Opening your library…</p>
        </main>
      )}
    </div>
  );
}

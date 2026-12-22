import { useState, type FormEvent } from 'react';
import { Button } from '../../ui/Button';
import { Popover } from '../../ui/Popover';
import { useShortcut } from '../../ui/useShortcut';
import { bookPercent, wholePercent } from '../toc/bookPercent';
import { parsePercent } from './parsePercent';
import styles from './GoToPosition.module.css';

export interface GoToPositionProps {
  progress: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chapterAt: (progress: number) => string | null;
  onGo: (progress: number) => void;
  focusHome: () => HTMLElement | null;
}

/** The percentage in the footer; pressing it (or Ctrl+G) asks for another one. */
export function GoToPosition({
  progress,
  open,
  onOpenChange,
  chapterAt,
  onGo,
  focusHome,
}: GoToPositionProps) {
  const shortcut = useShortcut('position.goto');
  return (
    <Popover
      label="Go to position"
      open={open}
      onOpenChange={onOpenChange}
      focusHome={focusHome}
      trigger={
        <button
          type="button"
          className={styles.percent}
          aria-label={`${bookPercent(progress)} read. Go to position`}
          title={shortcut ? `Go to position (${shortcut})` : 'Go to position'}
        >
          {bookPercent(progress)}
        </button>
      }
    >
      <GoToForm
        progress={progress}
        chapterAt={chapterAt}
        onGo={(to) => {
          onOpenChange(false);
          onGo(to);
        }}
      />
    </Popover>
  );
}

function GoToForm({
  progress,
  chapterAt,
  onGo,
}: Pick<GoToPositionProps, 'progress' | 'chapterAt' | 'onGo'>) {
  const [text, setText] = useState(() => String(wholePercent(progress)));
  const [tried, setTried] = useState(false);
  const target = parsePercent(text);
  const invalid = target === null && (tried || text.trim() !== '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (target === null) setTried(true);
    else onGo(target);
  };
  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <div className={styles.row}>
        <label htmlFor="reader-goto">Go to</label>
        <span className={styles.field}>
          <input
            id="reader-goto"
            className={styles.input}
            value={text}
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={invalid}
            aria-describedby="reader-goto-hint"
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setText(e.currentTarget.value)}
          />
          <span aria-hidden="true">%</span>
        </span>
        <Button type="submit" variant="primary">
          Go
        </Button>
      </div>
      <p id="reader-goto-hint" className={styles.hint} data-invalid={invalid || undefined}>
        {invalid
          ? 'Enter a number from 0 to 100.'
          : (target !== null && chapterAt(target)) || 'Percent of the book'}
      </p>
    </form>
  );
}

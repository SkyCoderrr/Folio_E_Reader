import { useId, useRef, useState } from 'react';
import type { TxtParagraphMode, TxtPreviewSplitResult } from '@contract/types';
import { Button, Dialog, NumberField, Segmented } from '../../ui/kit';
import { ApplyButton } from './ApplyButton';
import { useFirstField } from './useFirstField';
import styles from './txt.module.css';

export interface ChapterDetectionValue {
  chapterRegex: string | null;
  headingMaxChars: number | null;
  paragraphMode: TxtParagraphMode | null;
}
export interface ChapterDetectionDefaults {
  chapterRegex: string;
  headingMaxChars: number;
  paragraphMode: TxtParagraphMode;
}
export interface ChapterPreview {
  state: 'idle' | 'loading' | 'ok' | 'error';
  count?: number;
  first20?: TxtPreviewSplitResult['first20'];
  error?: string;
  /** The pattern itself is wrong (not the file, not the database). */
  invalid?: boolean;
  /** Where the pattern breaks. */
  detail?: string | null;
}
export interface ChapterDetectionDialogProps {
  onClose: () => void;
  /** The book's own rules; undefined while they load. */
  value: ChapterDetectionValue | undefined;
  defaults: ChapterDetectionDefaults;
  preview: ChapterPreview;
  /** Why the rules could not be loaded or applied. */
  error?: string;
  busy?: boolean;
  /** Called on every edit; the caller debounces (250 ms). */
  onPreview: (value: ChapterDetectionValue) => void;
  onApply: (value: ChapterDetectionValue) => void;
}

const MODES: { value: TxtParagraphMode; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'line', label: 'Every line' },
  { value: 'blank', label: 'Blank line' },
];

export function ChapterDetectionDialog({
  onClose,
  value,
  defaults,
  preview,
  error,
  busy = false,
  onPreview,
  onApply,
}: ChapterDetectionDialogProps) {
  /** What the user changed; null until then, so the book's rules show as they arrive. */
  const [edited, setEdited] = useState<ChapterDetectionDefaults | null>(null);
  const errorId = useId();
  const pattern = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const firstField = useFirstField(body, 'textarea', !!value);
  const own: ChapterDetectionDefaults = {
    chapterRegex: value?.chapterRegex ?? defaults.chapterRegex,
    headingMaxChars: value?.headingMaxChars ?? defaults.headingMaxChars,
    paragraphMode: value?.paragraphMode ?? defaults.paragraphMode,
  };
  const draft = edited ?? own;
  const same = (other: ChapterDetectionDefaults) =>
    draft.chapterRegex === other.chapterRegex &&
    draft.headingMaxChars === other.headingMaxChars &&
    draft.paragraphMode === other.paragraphMode;
  // null = "use the global setting", so values equal to the default collapse to null.
  const build = (d: ChapterDetectionDefaults): ChapterDetectionValue => ({
    chapterRegex: d.chapterRegex === defaults.chapterRegex ? null : d.chapterRegex,
    headingMaxChars: d.headingMaxChars === defaults.headingMaxChars ? null : d.headingMaxChars,
    paragraphMode: d.paragraphMode === defaults.paragraphMode ? null : d.paragraphMode,
  });
  const edit = (patch: Partial<ChapterDetectionDefaults>) => {
    const next = { ...draft, ...patch };
    setEdited(next);
    onPreview(build(next));
  };

  // Validation happens after the user acts, never on open.
  const invalid = edited !== null && preview.state === 'error' && !!preview.invalid;
  // Not while the preview runs: committing a field on the way to Apply starts one, and a button that
  // goes grey under the pointer swallows the click. Applying checks the pattern again anyway.
  const canApply = !!value && draft.chapterRegex.trim() !== '';

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      dirty={!same(own) && 'ask'}
      initialFocus={firstField}
      title="Chapter detection"
      description="A chapter starts at every line that matches the pattern and is short enough."
      actions={
        <>
          <Button
            variant="ghost"
            className={styles.reset}
            disabled={!value || busy || same(defaults)}
            onClick={() => {
              edit(defaults);
              pattern.current?.focus(); // the button goes grey, and would drop the focus
            }}
          >
            Reset to default
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <ApplyButton
            busy={busy}
            disabled={!canApply}
            blocked={invalid}
            onClick={() => (invalid ? pattern.current?.focus() : onApply(build(draft)))}
          />
        </>
      }
    >
      <div ref={body} className={styles.body} data-wide="">
        {value ? (
          <>
            <label className={styles.field}>
              <span className={styles.label}>Chapter heading pattern (regular expression)</span>
              <textarea
                ref={pattern}
                className={styles.regex}
                aria-label="Chapter heading pattern"
                aria-invalid={invalid}
                aria-describedby={invalid ? errorId : undefined}
                spellCheck={false}
                rows={4}
                maxLength={1000}
                value={draft.chapterRegex}
                onChange={(e) => edit({ chapterRegex: e.target.value })}
              />
            </label>
            {invalid ? (
              <p role="alert" id={errorId} className={styles.error}>
                {preview.error}
                {preview.detail ? <span className={styles.detail}>{preview.detail}</span> : null}
              </p>
            ) : null}
            <div className={styles.row}>
              <span>Longest heading, in characters</span>
              <NumberField
                aria-label="Longest heading, in characters"
                value={draft.headingMaxChars}
                min={4}
                max={100}
                step={1}
                onCommit={(v) => {
                  if (v !== null && v !== draft.headingMaxChars) edit({ headingMaxChars: v });
                }}
              />
            </div>
            <div className={styles.row}>
              <span>Start a new paragraph at</span>
              <Segmented
                label="Start a new paragraph at"
                value={draft.paragraphMode}
                options={MODES}
                onChange={(paragraphMode) => edit({ paragraphMode })}
              />
            </div>
            <Preview preview={preview} />
          </>
        ) : error ? null : (
          <p role="status" className={styles.loading}>
            Loading…
          </p>
        )}
        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/** What the rules find. The last result stays, dimmed, while the next one is worked out. */
function Preview({ preview }: { preview: ChapterPreview }) {
  const { state, count, first20 = [] } = preview;
  const failed = state === 'error' && !preview.invalid;
  return (
    <section
      className={styles.preview}
      aria-label="Chapters found"
      data-stale={state !== 'ok' || undefined}
    >
      <div className={styles.previewHead} aria-live="polite">
        {failed ? (
          <span className={styles.error}>{preview.error}</span>
        ) : count === undefined ? (
          state === 'error' ? 'No preview' : 'Finding chapters…'
        ) : count === 0 ? (
          'No chapters found'
        ) : (
          <>
            {`${count.toLocaleString('en-US')} ${count === 1 ? 'chapter' : 'chapters'} found`}
            {count > first20.length ? (
              <span className={styles.hint}>{`First ${first20.length} shown`}</span>
            ) : null}
          </>
        )}
      </div>
      {count === 0 ? (
        <p className={styles.none}>The book will be split into parts of equal length.</p>
      ) : (
        // A scroll container has to be reachable by keyboard.
        <ol className={styles.previewList} aria-label="Detected chapters" tabIndex={first20.length ? 0 : -1}>
          {first20.map((h, i) => (
            <li key={i}>{h}</li>
          ))}
        </ol>
      )}
    </section>
  );
}

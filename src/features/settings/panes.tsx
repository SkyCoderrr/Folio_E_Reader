import { useId, useRef, useState } from 'react';
import type { Settings, SettingsPatch } from '@contract/types';
import { Button, Segmented, Select, Switch } from '../../ui/kit';
import { undoToast } from '../../ui/undoToast';
import defaultsJson from '../../../contract/settings.defaults.json';
import { AppearanceGroup } from './AppearanceGroup';
import { Group, NumSetting, Row } from './controls';
import { TWO_PAGES_TURN } from './layoutCopy';
import styles from './settings.module.css';

const D = defaultsJson as unknown as Settings;

type Section = 'layout' | 'chrome' | 'cursor' | 'scroll' | 'autoscroll' | 'txt' | 'stats';
export interface PaneProps {
  settings: Settings;
  onPatch: (patch: SettingsPatch) => void;
}

const patchOf = (section: string, key: string, v: unknown) =>
  ({ [section]: { [key]: v } }) as SettingsPatch;

/** A slider setting bound to settings[section][key]; the reset dot patches null (= default). */
function Num<S extends Section>(
  p: PaneProps & {
    section: S;
    k: keyof Settings[S] & string;
    label: string;
    unit: string;
    min: number;
    max: number;
    step?: number;
    scale?: number;
    hint?: string;
  },
) {
  const { section, k, settings, onPatch, ...rest } = p;
  return (
    <NumSetting
      {...rest}
      value={settings[section][k] as number}
      def={D[section][k] as number}
      onChange={(v) => onPatch(patchOf(section, k, v))}
      onReset={() => onPatch(patchOf(section, k, null))}
    />
  );
}

export function GeneralPane({ settings, onPatch }: PaneProps) {
  return (
    <>
      <Group title="Window">
        <Row
          title="Title bar"
          hint="Custom blends into the app; Windows uses the system frame. Applies after restart."
        >
          <Segmented
            label="Title bar"
            value={settings.window.titleBar}
            options={[
              { value: 'custom', label: 'Custom' },
              { value: 'native', label: 'Windows' },
            ]}
            onChange={(v) => onPatch({ window: { titleBar: v } })}
          />
        </Row>
      </Group>
    </>
  );
}

export function ReadingPane(p: PaneProps) {
  const { settings: s, onPatch } = p;
  const cursorOn = s.cursor.autoHideDelayMs !== 0;
  const twoPages = s.reader.pagesPerView === 2;
  const flowHint = useId();
  return (
    <>
      <AppearanceGroup />
      <Group title="Layout">
        <Row
          title="Reading flow"
          hint={
            <span id={flowHint}>
              {twoPages
                ? `${TWO_PAGES_TURN} Choose one page to scroll.`
                : 'Scroll runs as one continuous column. Paged turns pages.'}
            </span>
          }
        >
          <Segmented
            label="Reading flow"
            value={twoPages ? 'paged' : s.reader.flow}
            disabled={twoPages}
            describedBy={flowHint}
            options={[
              { value: 'scroll', label: 'Scroll' },
              { value: 'paged', label: 'Paged' },
            ]}
            onChange={(v) => onPatch({ reader: { flow: v } })}
          />
        </Row>
        <Row
          title="Pages per view"
          hint="Two pages sit side by side when the window is wide enough."
        >
          <Segmented
            label="Pages per view"
            value={String(s.reader.pagesPerView) as '1' | '2'}
            options={[
              { value: '1', label: 'One page' },
              { value: '2', label: 'Two pages' },
            ]}
            onChange={(v) => onPatch({ reader: { pagesPerView: v === '2' ? 2 : 1 } })}
          />
        </Row>
        <Num
          {...p}
          section="layout"
          k="minSpreadWidthPx"
          label="Minimum width for two pages"
          unit="px"
          min={600}
          max={3000}
          step={50}
          hint="Narrower windows fall back to one page."
        />
        <Row
          title="Publisher styles in EPUB"
          hint="How far your font and spacing replace the book’s own. Balanced keeps its headings and italics."
        >
          <Select
            label="Publisher styles in EPUB"
            value={s.epub.styleOverride}
            options={[
              { value: 'minimal', label: 'Minimal' },
              { value: 'balanced', label: 'Balanced' },
              { value: 'full', label: 'Replace all' },
            ]}
            onChange={(v) => onPatch({ epub: { styleOverride: v } })}
          />
        </Row>
      </Group>
      <Group title="While reading">
        <Row
          title="Reading progress"
          hint="Small text in the page footer that stays visible while the toolbar is hidden."
        >
          <Segmented
            label="Reading progress"
            value={s.chrome.footerProgress}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'percent', label: 'Percentage' },
              { value: 'chapter', label: 'Chapter' },
              { value: 'both', label: 'Both' },
            ]}
            onChange={(v) => onPatch({ chrome: { footerProgress: v } })}
          />
        </Row>
        <Num
          {...p}
          section="chrome"
          k="autoHideDelayMs"
          label="Hide toolbar after"
          unit="s"
          scale={1000}
          min={0.5}
          max={10}
          step={0.1}
        />
        <Switch
          label="Hide the mouse cursor when idle"
          checked={cursorOn}
          onChange={(on) =>
            onPatch({ cursor: { autoHideDelayMs: on ? D.cursor.autoHideDelayMs || 1500 : 0 } })
          }
        />
        {cursorOn ? (
          <Num
            {...p}
            section="cursor"
            k="autoHideDelayMs"
            label="Hide cursor after"
            unit="s"
            scale={1000}
            min={0.5}
            max={10}
            step={0.1}
          />
        ) : null}
      </Group>
    </>
  );
}

export function ScrollingPane(p: PaneProps) {
  const { settings: s, onPatch } = p;
  return (
    <>
      <Group title="Arrow keys">
        <Num
          {...p}
          section="scroll"
          k="arrowSpeed"
          label="Speed"
          unit="px/s"
          min={60}
          max={4000}
          step={10}
        />
        <Num
          {...p}
          section="scroll"
          k="startRampMs"
          label="Start ramp"
          hint="How long scrolling takes to reach its speed."
          unit="ms"
          min={0}
          max={400}
          step={10}
        />
        <Num
          {...p}
          section="scroll"
          k="stopDecelMs"
          label="Stop easing"
          hint="How long scrolling takes to come to rest."
          unit="ms"
          min={0}
          max={500}
          step={10}
        />
        <Num
          {...p}
          section="scroll"
          k="tapLines"
          label="Lines per tap"
          unit="lines"
          min={1}
          max={10}
        />
        <Num
          {...p}
          section="scroll"
          k="pageOverlapLines"
          label="Page overlap"
          hint="Lines kept from the last screen when you move by a page."
          unit="lines"
          min={0}
          max={10}
        />
      </Group>
      <Group title="Acceleration">
        <Switch
          label="Speed up while a key is held"
          checked={s.scroll.acceleration}
          onChange={(v) => onPatch({ scroll: { acceleration: v } })}
        />
        {s.scroll.acceleration ? (
          <>
            <Num
              {...p}
              section="scroll"
              k="accelMax"
              label="Top speed multiplier"
              unit="×"
              min={1}
              max={6}
              step={0.1}
            />
            <Num
              {...p}
              section="scroll"
              k="accelRampMs"
              label="Time to top speed"
              unit="ms"
              min={100}
              max={4000}
              step={50}
            />
          </>
        ) : null}
      </Group>
      <Group title="Auto-scroll">
        <Num {...p} section="autoscroll" k="speed" label="Speed" unit="px/s" min={5} max={400} />
        <Num
          {...p}
          section="autoscroll"
          k="step"
          label="Faster / slower step"
          unit="%"
          min={1}
          max={50}
        />
        <Switch
          label="Pause when the window loses focus"
          checked={s.autoscroll.pauseOnBlur}
          onChange={(v) => onPatch({ autoscroll: { pauseOnBlur: v } })}
        />
      </Group>
    </>
  );
}

const SORTS = [
  { value: 'lastRead', label: 'Last read' },
  { value: 'added', label: 'Date added' },
  { value: 'title', label: 'Title' },
  { value: 'author', label: 'Author' },
  { value: 'progress', label: 'Progress' },
] as const;

export function LibraryPane({
  settings: s,
  onPatch,
  libraryDir,
  onPickLibraryFolder,
  onResetLibraryFolder,
}: PaneProps & {
  libraryDir: string;
  onPickLibraryFolder: () => void;
  onResetLibraryFolder: () => void;
}) {
  return (
    <>
      <Group title="Library folder">
        <Row
          title="Books are copied to"
          hint={
            <span className={styles.mono} data-testid="library-dir">
              {libraryDir}
            </span>
          }
        >
          <Button onClick={onPickLibraryFolder}>Change…</Button>
          <Button
            variant="ghost"
            disabled={s.library.folder === null}
            onClick={onResetLibraryFolder}
          >
            Reset to default
          </Button>
        </Row>
        <Row
          title="Storage"
          hint="Folio always reads its own copy, so moving or deleting the original file is safe."
        >
          <span className={styles.rowHint}>Copy</span>
        </Row>
      </Group>
      <Group title="Library view">
        <Row title="View">
          <Segmented
            label="Library view"
            value={s.library.view}
            options={[
              { value: 'grid', label: 'Grid' },
              { value: 'list', label: 'List' },
            ]}
            onChange={(v) => onPatch({ library: { view: v } })}
          />
        </Row>
        <Row title="Sort by">
          <Select
            label="Sort by"
            value={s.library.sort}
            options={[...SORTS]}
            onChange={(v) => onPatch({ library: { sort: v } })}
          />
        </Row>
        <Row title="Sort direction">
          <Segmented
            label="Sort direction"
            value={s.library.sortDir}
            options={[
              { value: 'asc', label: 'Ascending' },
              { value: 'desc', label: 'Descending' },
            ]}
            onChange={(v) => onPatch({ library: { sortDir: v } })}
          />
        </Row>
        <Row title="Show">
          <Select
            label="Show"
            value={s.library.filter}
            options={[
              { value: 'all', label: 'All' },
              { value: 'reading', label: 'Reading' },
              { value: 'unread', label: 'Unread' },
              { value: 'finished', label: 'Finished' },
            ]}
            onChange={(v) => onPatch({ library: { filter: v } })}
          />
        </Row>
      </Group>
    </>
  );
}

export function TxtPane({
  refusedRegex,
  ...p
}: PaneProps & {
  /** The pattern last sent that the engine could not read: it was not saved. */
  refusedRegex?: string;
}) {
  const { settings: s, onPatch } = p;
  const [edit, setEdit] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const draft = edit ?? refusedRegex ?? s.txt.chapterRegex;
  const [invalid, setErr] = useState<string | null>(null);
  const err =
    invalid ??
    (edit === null && refusedRegex !== undefined
      ? 'This pattern is not valid, so it was not saved. Check for an unclosed bracket, or reset it.'
      : null);
  // Validate only when the user commits (blur). The engine validates the syntax itself: its
  // dialect is not the browser's, so nothing here can judge it beforehand.
  const commit = () => {
    if (edit === null) return;
    if (draft === s.txt.chapterRegex && refusedRegex === undefined) {
      setErr(null);
      setEdit(null);
      return;
    }
    if (draft.trim().length === 0 || draft.length > 1000) {
      setErr('Use 1 to 1000 characters.');
      return;
    }
    setErr(null);
    setEdit(null);
    onPatch({ txt: { chapterRegex: draft } });
  };
  return (
    <>
      <Group title="Chapters">
        <Row
          title="Chapter heading pattern"
          hint="A regular expression. Lines that match it start a new chapter in TXT books."
        />
        <textarea
          ref={field}
          className={styles.textarea}
          aria-label="Chapter heading pattern"
          spellCheck={false}
          value={draft}
          onChange={(e) => setEdit(e.target.value)}
          onBlur={commit}
          aria-invalid={err !== null}
          aria-describedby={err ? 'chapter-pattern-error' : undefined}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || edit === null) return;
            e.preventDefault(); // drops the draft; the next Escape leaves Settings
            setErr(null);
            setEdit(null);
          }}
        />
        {err ? (
          <div id="chapter-pattern-error" className={styles.error} role="alert">
            {err}
          </div>
        ) : null}
        <div>
          <Button
            variant="ghost"
            disabled={draft === D.txt.chapterRegex}
            onClick={() => {
              field.current?.focus(); // the button is disabled once the default is back
              setErr(null);
              setEdit(null);
              onPatch({ txt: { chapterRegex: null } });
              // What was typed is saved by now, unless it cannot be.
              const own = edit === null ? draft : s.txt.chapterRegex;
              if (own !== D.txt.chapterRegex)
                undoToast('chapter-pattern', 'Pattern reset', {
                  undo: () => onPatch({ txt: { chapterRegex: own } }),
                });
            }}
          >
            Reset to default
          </Button>
        </div>
        <Num
          {...p}
          section="txt"
          k="headingMaxChars"
          label="Longest heading"
          unit="characters"
          min={4}
          max={100}
        />
        <Num
          {...p}
          section="txt"
          k="fallbackChunkChars"
          label="Section size without chapters"
          unit="characters"
          min={2000}
          max={100000}
          step={1000}
        />
      </Group>
      <Group title="Paragraphs">
        <Row title="Start a new paragraph at" hint="Auto picks lines or blank lines from the text.">
          <Select
            label="Start a new paragraph at"
            value={s.txt.paragraphMode}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'line', label: 'Every line' },
              { value: 'blank', label: 'Blank line' },
            ]}
            onChange={(v) => onPatch({ txt: { paragraphMode: v } })}
          />
        </Row>
      </Group>
    </>
  );
}

export function StatsPane(p: PaneProps) {
  const { settings: s, onPatch } = p;
  return (
    <Group>
      <Switch
        label="Track reading time"
        checked={s.stats.enabled}
        onChange={(v) => onPatch({ stats: { enabled: v } })}
      />
      {s.stats.enabled ? (
        <Num
          {...p}
          section="stats"
          k="idleTimeoutSec"
          label="Stop counting after idle"
          hint="Time without turning a page or scrolling is left out after this."
          unit="min"
          scale={60}
          min={0.5}
          max={15}
          step={0.5}
        />
      ) : null}
    </Group>
  );
}

export function AboutPane({
  appVersion,
  contractVersion,
}: {
  appVersion: string;
  contractVersion: string;
}) {
  return (
    <Group>
      <Row title="Folio">
        <span>Local e-book reader</span>
      </Row>
      <Row title="Version">
        <span className={styles.mono}>{appVersion}</span>
      </Row>
      <Row title="Contract version">
        <span className={styles.mono}>{contractVersion}</span>
      </Row>
    </Group>
  );
}

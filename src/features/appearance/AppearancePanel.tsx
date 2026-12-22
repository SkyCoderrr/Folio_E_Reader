import { useId, useState, type ReactNode } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import { Switch } from '../../ui/kit';
import {
  Choice,
  ColorRow,
  FontRow,
  LineHeight,
  SelectionRows,
  StyleSlider,
  TextSize,
  ToggleRow,
} from './controls';
import { Themes } from './Themes';
import { setStyle, useOverridden, useStyleValue } from './styleHooks';
import styles from './appearance.module.css';

interface Props {
  open: boolean;
  /** Opened with the keyboard: no slide animation (PRD 6.6). */
  instant?: boolean;
  onClose: () => void;
}

function Section({
  title,
  first = false,
  children,
}: {
  title: string;
  /** What a sheet shows before scrolling: it leaves out the heading there. */
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={styles.section} aria-label={title} data-first={first || undefined}>
      <h3 className={styles.heading}>{title}</h3>
      {children}
    </section>
  );
}

/** 0 = fill; otherwise 15–120 em (a switch avoids a dead 1–14 range). */
function LineWidth() {
  const path = 'layout.maxLineWidthEm';
  const fill = useStyleValue<number>(path) === 0;
  return (
    <>
      <Switch
        label="Use the full window width"
        checked={fill}
        onChange={(v) => setStyle(path, v ? 0 : 36)}
      />
      {fill ? null : (
        <StyleSlider label="Line width" path={path} min={15} max={120} step={1} unit="em" />
      )}
    </>
  );
}

function Indent() {
  const mode = useStyleValue<string>('text.indentMode');
  return (
    <>
      <Choice
        label="First-line indent"
        path="text.indentMode"
        options={[
          { value: 'publisher', label: 'As published' },
          { value: 'force', label: 'Always' },
          { value: 'none', label: 'None' },
        ]}
      />
      {mode === 'none' ? null : (
        <StyleSlider
          label="Indent size"
          path="text.indentSize"
          min={0}
          max={4}
          step={0.5}
          unit="em"
        />
      )}
    </>
  );
}

/** The themes cover most needs; single colours stay folded away until asked for. */
function CustomColours() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const modified = useOverridden('colors');
  return (
    <section className={styles.section} aria-label="Custom colours">
      <h3 className={styles.heading}>
        <button
          type="button"
          className={styles.disclosure}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          Custom colours
          {modified ? <span className={styles.changed}>Changed</span> : null}
          <ChevronRight
            className={styles.chevron}
            size={16}
            strokeWidth={1.5}
            aria-hidden
          />
        </button>
      </h3>
      <div id={id} className={styles.fold} hidden={!open}>
        {open ? (
          <>
            <ColorRow label="Background" path="colors.background" />
            <ColorRow label="Text" path="colors.text" />
            <ColorRow label="Links and accent" path="colors.accent" />
            <SelectionRows />
          </>
        ) : null}
      </div>
    </section>
  );
}

/**
 * Appearance panel (PRD 6.7), most used first: theme, text size, font, spacing, page layout.
 * Beside the text, or a sheet in a narrow window (panelMode). Stays mounted so it can slide out.
 */
export function AppearancePanel({ open, instant = false, onClose }: Props) {
  return (
    <aside
      className={styles.panel}
      data-open={open}
      data-instant={instant}
      aria-label="Appearance"
      aria-hidden={!open}
      inert={!open}
    >
      <header className={styles.header}>
        <h2 className={styles.title}>Appearance</h2>
        <IconButton label="Close" align="end" action="appearance.toggle" onClick={onClose}>
          <X size={16} strokeWidth={1.5} aria-hidden />
        </IconButton>
      </header>
      <div className={styles.scroll}>
        <Section title="Theme" first>
          <Themes />
        </Section>
        <Section title="Text" first>
          <TextSize />
          <FontRow label="Latin font" path="font.latin" />
          <FontRow label="Chinese, Japanese and Korean font" path="font.cjk" cjk />
          <StyleSlider label="Weight" path="font.weight" min={100} max={900} step={10} />
          <Choice
            label="If a font is missing"
            path="font.fallback"
            options={[
              { value: 'serif', label: 'Use serif' },
              { value: 'sans-serif', label: 'Use sans-serif' },
            ]}
          />
        </Section>
        <Section title="Spacing">
          <LineHeight />
          <StyleSlider
            label="Paragraph spacing"
            path="text.paragraphSpacing"
            min={0}
            max={3}
            step={0.1}
            unit="em"
          />
          <StyleSlider
            label="Letter spacing"
            path="text.letterSpacing"
            min={-0.05}
            max={0.3}
            step={0.005}
            unit="em"
          />
          <Indent />
        </Section>
        <Section title="Page layout">
          <Choice
            label="Alignment"
            path="text.align"
            options={[
              { value: 'publisher', label: 'As published' },
              { value: 'left', label: 'Left' },
              { value: 'justify', label: 'Justified' },
            ]}
          />
          <LineWidth />
          <StyleSlider
            label="Side margins"
            path="layout.marginX"
            min={0}
            max={400}
            step={1}
            unit="px"
          />
          <StyleSlider
            label="Top and bottom margins"
            path="layout.marginY"
            min={0}
            max={200}
            step={1}
            unit="px"
          />
          <StyleSlider
            label="Gap between pages"
            path="layout.pageGap"
            min={0}
            max={200}
            step={1}
            unit="px"
          />
        </Section>
        <Section title="Chinese, Japanese and Korean">
          <ToggleRow label="Tighten punctuation" path="cjk.punctuationTrim" />
          <ToggleRow label="Space between CJK and Latin text" path="cjk.autospace" />
        </Section>
        <CustomColours />
      </div>
    </aside>
  );
}

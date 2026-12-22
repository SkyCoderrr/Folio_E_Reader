import type { ReactNode } from 'react';
import { useSettings } from '../../state/settingsStore';
import { useShortcut } from '../../ui/useShortcut';
import { ColourRows, LineHeight, TextSize } from '../appearance/controls';
import { FontPicker } from '../appearance/FontPicker';
import { ThemeBar } from '../appearance/ThemeBar';
import { THEMES_ROOT } from '../appearance/themeActions';
import { Themes } from '../appearance/Themes';
import { resetStyle, setStyle, useOverridden, useStyleValue } from '../appearance/styleHooks';
import { Group, Row } from './controls';
import styles from './settings.module.css';

function StyleRow({ title, path, children }: { title: string; path: string; children: ReactNode }) {
  const modified = useOverridden(path);
  return (
    <Row title={title} wide onReset={modified ? () => resetStyle(path) : undefined}>
      {children}
    </Row>
  );
}

function FontRow({ title, path, cjk }: { title: string; path: string; cjk?: boolean }) {
  const value = useStyleValue<string>(path);
  return (
    <StyleRow title={title} path={path}>
      <FontPicker label={title} value={value} cjk={cjk} onChange={(f) => setStyle(path, f)} />
    </StyleRow>
  );
}

const PREVIEW_HEIGHT = 158;
/**
 * What the choices below look like on a page, without opening a book. Both samples end on a whole
 * line; when the text is too large to stack them they stand side by side, so each font still shows.
 */
function Preview() {
  const { colors, font, text } = useSettings((s) => s.effectiveStyle);
  const lines = Math.max(1, Math.floor(PREVIEW_HEIGHT / (font.size * text.lineHeight)));
  const stacked = lines > 3;
  const clip = (count: number) => ({ maxHeight: `${count}lh` });
  return (
    <div
      className={styles.preview}
      data-stacked={stacked}
      role="img"
      aria-label="Preview of the reading page"
      style={{
        background: colors.background,
        color: colors.text,
        fontFamily: `"${font.latin}", "${font.cjk}", ${font.fallback}`,
        fontSize: font.size,
        fontWeight: font.weight,
        lineHeight: text.lineHeight,
        letterSpacing: `${text.letterSpacing}em`,
      }}
    >
      <p style={clip(stacked ? lines - 1 : lines)}>
        It was the best of times, it was the worst of times, it was the age of{' '}
        <span style={{ color: colors.accent }}>wisdom</span>.
      </p>
      <p lang="zh-Hans" style={clip(stacked ? 1 : lines)}>
        滚滚长江东逝水，浪花淘尽英雄。
      </p>
    </div>
  );
}

/** The Appearance panel's most used controls, so the look can be set before a book is open. */
export function AppearanceGroup() {
  const key = useShortcut('appearance.toggle');
  const editing = useSettings((s) => s.edit !== null);
  return (
    <Group title="Appearance">
      <Preview />
      <div className={styles.look} {...THEMES_ROOT}>
        <div className={styles.themes} data-editing={editing || undefined}>
          {editing ? null : <Themes />}
          <ThemeBar />
        </div>
        {editing ? (
          <div className={styles.colours}>
            <ColourRows />
          </div>
        ) : null}
        <StyleRow title="Text size" path="font.size">
          <TextSize bare />
        </StyleRow>
        <FontRow title="Latin font" path="font.latin" />
        <FontRow title="Chinese, Japanese and Korean font" path="font.cjk" cjk />
        <StyleRow title="Line height" path="text.lineHeight">
          <LineHeight bare />
        </StyleRow>
        <p className={styles.rowHint}>
          For {editing ? 'spacing and margins' : 'spacing, margins and single colours'}, open a book
          and choose Appearance{key ? ` (${key})` : ''}.
          {editing ? ' The edit stays open until you save or cancel it.' : null}
        </p>
      </div>
    </Group>
  );
}

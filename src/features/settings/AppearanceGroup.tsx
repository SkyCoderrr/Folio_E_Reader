import type { ReactNode } from 'react';
import { useSettings } from '../../state/settingsStore';
import { useShortcut } from '../../ui/useShortcut';
import { LineHeight, TextSize } from '../appearance/controls';
import { FontPicker } from '../appearance/FontPicker';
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

/** What the choices below look like on a page, without opening a book. */
function Preview() {
  const { colors, font, text } = useSettings((s) => s.effectiveStyle);
  return (
    <div
      className={styles.preview}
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
      <p>
        It was the best of times, it was the worst of times, it was the age of{' '}
        <span style={{ color: colors.accent }}>wisdom</span>.
      </p>
      <p lang="zh-Hans">滚滚长江东逝水，浪花淘尽英雄。</p>
    </div>
  );
}

/** The Appearance panel's most used controls, so the look can be set before a book is open. */
export function AppearanceGroup() {
  const key = useShortcut('appearance.toggle');
  return (
    <Group title="Appearance">
      <Preview />
      <Themes />
      <StyleRow title="Text size" path="font.size">
        <TextSize bare />
      </StyleRow>
      <FontRow title="Latin font" path="font.latin" />
      <FontRow title="Chinese, Japanese and Korean font" path="font.cjk" cjk />
      <StyleRow title="Line height" path="text.lineHeight">
        <LineHeight bare />
      </StyleRow>
      <p className={styles.rowHint}>
        For spacing, margins and single colours, open a book and choose Appearance
        {key ? ` (${key})` : ''}.
      </p>
    </Group>
  );
}

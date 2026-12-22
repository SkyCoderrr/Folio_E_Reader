import { expect, it } from 'vitest';
import type { Preset } from '@contract/types';
import { BUILTIN_PRESETS } from '../../engine/style/readingStyle';
import { nameProblem, suggestedName } from './themeActions';

const own = (name: string): Preset => ({ ...BUILTIN_PRESETS[0]!, id: name, name, builtIn: false });
const night = BUILTIN_PRESETS.find((p) => p.id === 'builtin.night')!;

it('suggests a name that is free and never too long', () => {
  expect(suggestedName(night, BUILTIN_PRESETS)).toBe('Night (custom)');
  expect(suggestedName(night, [own('night (custom)')])).toBe('Night (custom 2)');
  expect(suggestedName(own('Evening'), [own('Evening')])).toBe('Evening 2');
  expect(suggestedName(own('Evening 2'), [own('Evening'), own('Evening 2')])).toBe('Evening 3');
  const long = suggestedName(own('😀'.repeat(60)), []);
  expect([...long]).toHaveLength(60);
  expect(long.endsWith('😀 2')).toBe(true);
});

it('names what is wrong with a name', () => {
  expect(nameProblem('  ', [])).toBe('Enter a name.');
  expect(nameProblem(' evening ', [own('Evening')])).toContain('already exists');
  expect(nameProblem('Evening', [own('Evening')], 'Evening')).toBe('');
});

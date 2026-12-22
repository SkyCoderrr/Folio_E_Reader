import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Locator } from '@contract/types';
import { ArrivalCue, CUE_MS } from './arrivalCue';

const at = { sectionIndex: 1, charOffset: 5 } as Locator;
const surface = { left: 300, top: 40 } as DOMRect;
const line = (top: number, height = 20) => ({ left: 420, right: 430, top, bottom: top + height, marginLeft: 400 });
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('stands beside the line, moves with it, and is gone after its time', () => {
  const changed = vi.fn();
  const cue = new ArrivalCue(changed);
  expect(cue.place(() => line(100), surface)).toBeNull();
  cue.show(at);
  expect(cue.place(() => line(100), surface)).toEqual({ id: 1, left: 92, top: 60, height: 20 });
  expect(cue.place(() => line(70), surface)).toMatchObject({ id: 1, top: 30 });
  expect(cue.place(() => line(70, 900), surface)!.height).toBe(64); // a picture
  vi.advanceTimersByTime(CUE_MS);
  expect(changed).toHaveBeenCalledTimes(2);
  expect(cue.place(() => line(70), surface)).toBeNull();
});

it('does not come back with a line that went out of sight; another jump starts it again', () => {
  const cue = new ArrivalCue(() => undefined);
  cue.show(at);
  expect(cue.place(() => null, surface)).toBeNull();
  expect(cue.place(() => line(100), surface)).toBeNull();
  cue.show(at);
  expect(cue.place(() => line(100), surface)!.id).toBe(2);
});

import { describe, expect, it, vi } from 'vitest';
import { PinSet, RendererEmitter } from './rendererParts';

describe('PinSet', () => {
  it('keeps a section pinned until every overlapping navigation released it', () => {
    const p = new PinSet();
    p.pin(3, 1);
    p.pin(3, 1);
    p.pin(3, -1);
    expect(p.pinned.has(3)).toBe(true);
    p.pin(3, -1);
    expect(p.pinned.has(3)).toBe(false);
  });
});

describe('RendererEmitter', () => {
  it('delivers, unsubscribes, and isolates throwing listeners', () => {
    const e = new RendererEmitter('test');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const got: number[] = [];
    e.on('section', () => {
      throw new Error('boom');
    });
    const off = e.on('section', ({ index }) => got.push(index));
    e.emit('section', { index: 1 });
    off();
    e.emit('section', { index: 2 });
    expect(got).toEqual([1]);
    expect(err).toHaveBeenCalledTimes(2);
    err.mockRestore();
  });
});

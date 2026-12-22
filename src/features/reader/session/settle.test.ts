import { afterEach, expect, it, vi } from 'vitest';
import { settleWithin } from './settle';

afterEach(() => void vi.useRealTimers());
it('waits for every task, failed ones included', async () => {
  const slow = vi.fn();
  await settleWithin(1000, [
    Promise.reject(new Error('disk')),
    Promise.resolve().then(slow),
    undefined,
  ]);
  expect(slow).toHaveBeenCalledOnce();
});
it('stops waiting for a task that never answers', async () => {
  vi.useFakeTimers();
  const done = vi.fn();
  void settleWithin(1500, [new Promise(() => undefined)]).then(done);
  await vi.advanceTimersByTimeAsync(1499);
  expect(done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(done).toHaveBeenCalledOnce();
});

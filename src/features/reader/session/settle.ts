/**
 * Waits for every task to finish or fail, but never longer than `ms`: leaving a book must not hang
 * on a write that fails or never answers. Late failures are left to the tasks' own reporting.
 */
export async function settleWithin(ms: number, tasks: readonly (Promise<unknown> | undefined)[]): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(tasks),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

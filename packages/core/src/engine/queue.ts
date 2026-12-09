/**
 * Runs tasks with bounded concurrency, in order of the input. A failed task does not stop the
 * others. Stops starting new tasks once `shouldStop` returns true.
 */
export async function runQueue<T>(
  items: readonly T[],
  concurrency: number,
  process: (item: T) => Promise<void>,
  shouldStop: () => boolean,
) {
  // One iterator shared by every lane, so each item is taken exactly once, in order.
  const pending = items.values();
  const errors: unknown[] = [];
  const lane = async () => {
    while (!shouldStop()) {
      const entry = pending.next();
      if (entry.done) return;
      try {
        await process(entry.value);
      } catch (reason) {
        errors.push(reason);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, lane));
  return errors;
}

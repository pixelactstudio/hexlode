/** Gives back a run slot. Calling it more than once does nothing. */
type ReleaseRun = () => void;

type RunSlot = { kind: "acquired"; release: ReleaseRun } | { kind: "busy" } | { kind: "caller-busy" };

interface RunPoolLimits {
  /** Runs the process works on at once. */
  maxConcurrent: number;
  /** Runs one caller may have in progress at once. */
  maxConcurrentPerCaller: number;
}

export interface RunPool {
  /** Takes a slot without waiting: a full pool answers at once, so the caller can be told to retry. */
  tryAcquire: (callerKey: string) => RunSlot;
  /** Runs in progress, for tests and logs. */
  readonly active: number;
}

/** A counting semaphore for the runs of one process, with a second count per caller. */
export function createRunPool(limits: RunPoolLimits): RunPool {
  let active = 0;
  const perCaller = new Map<string, number>();

  return {
    get active() {
      return active;
    },
    tryAcquire(callerKey) {
      const callerActive = perCaller.get(callerKey) ?? 0;
      if (callerActive >= limits.maxConcurrentPerCaller) return { kind: "caller-busy" };
      if (active >= limits.maxConcurrent) return { kind: "busy" };
      active += 1;
      perCaller.set(callerKey, callerActive + 1);
      let released = false;
      return {
        kind: "acquired",
        release: () => {
          if (released) return;
          released = true;
          active -= 1;
          const remaining = (perCaller.get(callerKey) ?? 1) - 1;
          if (remaining > 0) perCaller.set(callerKey, remaining);
          else perCaller.delete(callerKey);
        },
      };
    },
  };
}

/** Gives back an inspection slot. Calling it more than once does nothing. */
export type ReleaseInspection = () => void;

export interface InspectionSlots {
  /** Takes a slot without waiting, or answers null when every slot is taken. */
  tryAcquire: () => ReleaseInspection | null;
}

/**
 * A counting semaphore for the module checks of one process. Each check runs a worker thread with
 * the module's own code, so the process runs only a few at once and tells other uploaders to retry.
 */
export function createInspectionSlots(maxConcurrent: number): InspectionSlots {
  let active = 0;
  return {
    tryAcquire() {
      if (active >= maxConcurrent) return null;
      active += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active -= 1;
      };
    },
  };
}

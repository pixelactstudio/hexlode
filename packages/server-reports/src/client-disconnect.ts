import { CAUSE_DEPTH_MAX } from "./constants";

/**
 * The servers start no aborts of their own, so an AbortError means the browser went away before
 * its request was read, such as a tab closing mid-upload. That is not a server error.
 */
export function isClientDisconnect(error: unknown): boolean {
  let current: unknown = error;
  // A few causes deep at most, in case a chain of causes loops.
  for (let depth = 0; depth < CAUSE_DEPTH_MAX && typeof current === "object" && current !== null; depth++) {
    if ((current as { name?: unknown }).name === "AbortError") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

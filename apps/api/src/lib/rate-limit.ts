/** Counts requests per key in fixed windows. Implementations must increment atomically. */
export interface RateLimitStore {
  /** Adds one request to the key's window and returns the window's count including it. */
  increment(key: string, windowStart: Date): Promise<number>;
  /** Deletes windows that ended before `before`. */
  sweep(before: Date): Promise<void>;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the window resets; at least 1. */
  resetSeconds: number;
}

export function windowStartOf(nowMs: number, windowMs: number): Date {
  return new Date(Math.floor(nowMs / windowMs) * windowMs);
}

export function secondsUntilReset(nowMs: number, windowMs: number): number {
  const resetAt = windowStartOf(nowMs, windowMs).getTime() + windowMs;
  return Math.max(1, Math.ceil((resetAt - nowMs) / 1000));
}

export interface RateLimiterOptions {
  store: RateLimitStore;
  windowMs: number;
  now?: () => number;
}

export type RateLimiter = (key: string, limit: number) => Promise<RateLimitDecision>;

/** A fixed-window limiter: the request that makes the count exceed `limit` and every later one fails. */
export function createRateLimiter({ store, windowMs, now = Date.now }: RateLimiterOptions): RateLimiter {
  return async (key, limit) => {
    const nowMs = now();
    const count = await store.increment(key, windowStartOf(nowMs, windowMs));
    return {
      allowed: count <= limit,
      limit,
      remaining: Math.max(0, limit - count),
      resetSeconds: secondsUntilReset(nowMs, windowMs),
    };
  };
}

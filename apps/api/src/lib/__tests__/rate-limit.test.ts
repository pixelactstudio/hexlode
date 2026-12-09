import { describe, expect, it } from "vite-plus/test";

import type { RateLimitStore } from "../rate-limit";
import { createRateLimiter, secondsUntilReset, windowStartOf } from "../rate-limit";

function memoryStore(): RateLimitStore & { counts: Map<string, number> } {
  const counts = new Map<string, number>();
  return {
    counts,
    increment: async (key, windowStart) => {
      const id = `${key}@${windowStart.toISOString()}`;
      const next = (counts.get(id) ?? 0) + 1;
      counts.set(id, next);
      return next;
    },
    sweep: async () => undefined,
  };
}

describe("windowStartOf", () => {
  it("floors the time to the start of its window", () => {
    expect(windowStartOf(125_000, 60_000).getTime()).toBe(120_000);
    expect(windowStartOf(120_000, 60_000).getTime()).toBe(120_000);
  });
});

describe("secondsUntilReset", () => {
  it("rounds up to whole seconds and never answers 0", () => {
    expect(secondsUntilReset(120_000, 60_000)).toBe(60);
    expect(secondsUntilReset(179_001, 60_000)).toBe(1);
    expect(secondsUntilReset(179_999, 60_000)).toBe(1);
  });
});

describe("createRateLimiter", () => {
  it("allows up to the limit in a window and refuses the request after it", async () => {
    let now = 60_000;
    const limit = createRateLimiter({ store: memoryStore(), windowMs: 60_000, now: () => now });
    const decisions = [];
    for (let index = 0; index < 4; index += 1) decisions.push(await limit("ip:203.0.113.1", 3));
    expect(decisions.map((decision) => decision.allowed)).toEqual([true, true, true, false]);
    expect(decisions.map((decision) => decision.remaining)).toEqual([2, 1, 0, 0]);
    now = 90_000;
    expect((await limit("ip:203.0.113.1", 3)).resetSeconds).toBe(30);
  });

  it("starts a fresh count in the next window", async () => {
    let now = 0;
    const limit = createRateLimiter({ store: memoryStore(), windowMs: 60_000, now: () => now });
    await limit("user:a", 1);
    expect((await limit("user:a", 1)).allowed).toBe(false);
    now = 60_000;
    expect((await limit("user:a", 1)).allowed).toBe(true);
  });

  it("counts each key on its own", async () => {
    const limit = createRateLimiter({ store: memoryStore(), windowMs: 60_000, now: () => 0 });
    await limit("user:a", 1);
    expect((await limit("user:b", 1)).allowed).toBe(true);
    expect((await limit("user:a", 1)).allowed).toBe(false);
  });
});

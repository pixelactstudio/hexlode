import { describe, expect, it } from "vite-plus/test";

import { createRunPool } from "../run-pool";

describe("createRunPool", () => {
  it("answers busy once every slot of the process is taken, and frees a slot on release", () => {
    const pool = createRunPool({ maxConcurrent: 2, maxConcurrentPerCaller: 1 });
    const first = pool.tryAcquire("user:a");
    const second = pool.tryAcquire("user:b");
    expect(first.kind).toBe("acquired");
    expect(second.kind).toBe("acquired");
    expect(pool.tryAcquire("user:c").kind).toBe("busy");
    expect(pool.active).toBe(2);

    if (first.kind !== "acquired") throw new Error("expected a slot");
    first.release();
    expect(pool.active).toBe(1);
    expect(pool.tryAcquire("user:c").kind).toBe("acquired");
  });

  it("holds each caller to its own limit before the process limit", () => {
    const pool = createRunPool({ maxConcurrent: 4, maxConcurrentPerCaller: 1 });
    const held = pool.tryAcquire("key:1");
    expect(pool.tryAcquire("key:1").kind).toBe("caller-busy");
    expect(pool.tryAcquire("key:2").kind).toBe("acquired");
    if (held.kind !== "acquired") throw new Error("expected a slot");
    held.release();
    expect(pool.tryAcquire("key:1").kind).toBe("acquired");
  });

  it("ignores a second release of the same slot", () => {
    const pool = createRunPool({ maxConcurrent: 1, maxConcurrentPerCaller: 1 });
    const slot = pool.tryAcquire("user:a");
    const other = pool.tryAcquire("user:b");
    expect(other.kind).toBe("busy");
    if (slot.kind !== "acquired") throw new Error("expected a slot");
    slot.release();
    const next = pool.tryAcquire("user:b");
    expect(next.kind).toBe("acquired");
    slot.release();
    expect(pool.active).toBe(1);
    expect(pool.tryAcquire("user:c").kind).toBe("busy");
  });
});

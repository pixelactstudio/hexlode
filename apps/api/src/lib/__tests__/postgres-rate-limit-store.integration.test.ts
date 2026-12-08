import { describe, expect, it } from "vite-plus/test";

import { inArray } from "@hexlode/database";
import { db } from "@hexlode/database/client";
import { rateLimit } from "@hexlode/database/schema";

import { QUOTA_KEY_PREFIX, QUOTA_WINDOW_MS, RATE_LIMIT_WINDOW_MS } from "../../constants";
import { createPostgresRateLimitStore } from "../postgres-rate-limit-store";

/** A moment long ago, so the sweep here touches no window another test counts in. */
const NOW = Date.UTC(2001, 0, 1, 12, 0, 0);

describe("createPostgresRateLimitStore", () => {
  it("counts each window of a key atomically", async () => {
    const store = createPostgresRateLimitStore(db);
    const key = `test:count:${crypto.randomUUID()}`;
    const windowStart = new Date(NOW);
    const counts = await Promise.all(Array.from({ length: 5 }, () => store.increment(key, windowStart)));
    expect(counts.toSorted((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  });

  it("sweeps request windows after a minute but keeps today's quota windows", async () => {
    const store = createPostgresRateLimitStore(db);
    const id = crypto.randomUUID();
    const keys = {
      oldRequests: `ip:${id}`,
      currentRequests: `user:${id}`,
      todaysQuota: `${QUOTA_KEY_PREFIX}compose:${id}`,
      yesterdaysQuota: `${QUOTA_KEY_PREFIX}compose:yesterday:${id}`,
    };
    const startOfToday = new Date(Math.floor(NOW / QUOTA_WINDOW_MS) * QUOTA_WINDOW_MS);
    await store.increment(keys.oldRequests, new Date(NOW - 5 * RATE_LIMIT_WINDOW_MS));
    await store.increment(keys.currentRequests, new Date(NOW));
    await store.increment(keys.todaysQuota, startOfToday);
    await store.increment(keys.yesterdaysQuota, new Date(startOfToday.getTime() - QUOTA_WINDOW_MS));

    await store.sweep({ requests: new Date(NOW - RATE_LIMIT_WINDOW_MS), quotas: new Date(NOW - QUOTA_WINDOW_MS) });

    const remaining = await db
      .select({ key: rateLimit.key })
      .from(rateLimit)
      .where(inArray(rateLimit.key, Object.values(keys)));
    expect(remaining.map((row) => row.key).toSorted()).toEqual([keys.currentRequests, keys.todaysQuota].toSorted());
  });
});

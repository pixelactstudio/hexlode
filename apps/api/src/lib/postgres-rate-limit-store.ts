import { and, lt, notLike, or, sql } from "@hexlode/database";
import type { Database } from "@hexlode/database/client";
import { rateLimit } from "@hexlode/database/schema";

import { QUOTA_KEY_PREFIX } from "../constants";
import type { RateLimitStore } from "./rate-limit";

/** Rate limit windows in Postgres, so every API instance shares one count. */
export function createPostgresRateLimitStore(database: Database): RateLimitStore {
  return {
    async increment(key, windowStart) {
      const [row] = await database
        .insert(rateLimit)
        .values({ key, windowStart, count: 1 })
        .onConflictDoUpdate({
          target: [rateLimit.key, rateLimit.windowStart],
          set: { count: sql`${rateLimit.count} + 1` },
        })
        .returning({ count: rateLimit.count });
      if (!row) throw new Error("rate limit upsert returned no row");
      return row.count;
    },
    async sweep({ requests, quotas }) {
      await database
        .delete(rateLimit)
        .where(
          or(
            and(lt(rateLimit.windowStart, requests), notLike(rateLimit.key, `${QUOTA_KEY_PREFIX}%`)),
            lt(rateLimit.windowStart, quotas),
          ),
        );
    },
  };
}

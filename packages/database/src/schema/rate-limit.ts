import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Fixed-window counters for the API's rate limits and daily quotas. A row counts the requests one
 * key (an IP, a user, an API key or a quota name) made in the window starting at `window_start`.
 */
export const rateLimit = pgTable(
  "rate_limit",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.key, table.windowStart] }),
    index("rate_limit_window_start_idx").on(table.windowStart),
    check("rate_limit_count_positive", sql`${table.count} > 0`),
  ],
);

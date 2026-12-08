import type { Health } from "@hexlode/api-contract/health/health.contract";
import { healthCheckRoute, HealthSchema } from "@hexlode/api-contract/health/health.contract";
import { sql } from "@hexlode/database";
import type { Database } from "@hexlode/database/client";

import { HEALTH_CHECK_CACHE_MS } from "../constants";
import { createRouter, defineRoute, implementRoute } from "../lib/hono";
import type { Logger } from "../lib/logger";
import { describeError } from "../lib/logger";

const DATABASE_PING_TIMEOUT_MS = 2_000;

async function pingDatabase(database: Database, logger: Logger): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("database ping timed out")), DATABASE_PING_TIMEOUT_MS);
  });
  try {
    await Promise.race([database.execute(sql`select 1`), timeout]);
    return true;
  } catch (error) {
    logger.warn("health_database_unavailable", describeError(error));
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function createHealthRoutes(
  database: Database,
  revision: string,
  logger: Logger,
  now: () => number = Date.now,
) {
  const route = implementRoute(healthCheckRoute, [] as const);
  // Calls within the window share one check, the one still running included.
  let lastCheck: { startedAt: number; databaseUp: Promise<boolean> } | null = null;
  const checkDatabase = () => {
    const startedAt = now();
    if (!lastCheck || startedAt - lastCheck.startedAt >= HEALTH_CHECK_CACHE_MS) {
      lastCheck = { startedAt, databaseUp: pingDatabase(database, logger) };
    }
    return lastCheck.databaseUp;
  };
  return createRouter().openapiRoutes([
    defineRoute(route, async (c) => {
      const databaseUp = await checkDatabase();
      const body: Health = HealthSchema.parse({
        status: databaseUp ? "ok" : "unavailable",
        database: databaseUp ? "ok" : "unavailable",
        revision,
      });
      c.header("Cache-Control", "no-store");
      return databaseUp ? c.json(body, 200) : c.json(body, 503);
    }),
  ]);
}

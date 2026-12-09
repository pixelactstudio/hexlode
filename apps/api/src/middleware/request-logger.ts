import type { MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";

import type { AppEnv } from "../lib/hono";
import type { Logger } from "../lib/logger";

/**
 * One line per request: method, matched route pattern, status, duration and caller kind. The path is
 * logged as its route pattern, so ids, slugs and query strings stay out of the logs.
 */
export function requestLogger(logger: Logger): MiddlewareHandler<AppEnv> {
  return createMiddleware<AppEnv>(async (c, next) => {
    const startedAt = performance.now();
    await next();
    logger.info("request", {
      requestId: c.get("requestId"),
      method: c.req.method,
      route: routePath(c, -1),
      status: c.res.status,
      durationMs: Math.round(performance.now() - startedAt),
      caller: c.get("principal")?.kind ?? "anonymous",
    });
  });
}

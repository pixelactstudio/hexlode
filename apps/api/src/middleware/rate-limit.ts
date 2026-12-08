import type { Context, MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";

import { rateLimitAddressOf } from "../lib/client-address";
import { TooManyRequestsError } from "../lib/errors";
import type { AppEnv } from "../lib/hono";
import { rateLimitKeyOf } from "../lib/principal";
import type { RateLimitDecision, RateLimiter } from "../lib/rate-limit";

function enforce(c: Context<AppEnv>, decision: RateLimitDecision) {
  c.header("RateLimit-Limit", String(decision.limit));
  c.header("RateLimit-Remaining", String(decision.remaining));
  c.header("RateLimit-Reset", String(decision.resetSeconds));
  if (!decision.allowed) {
    c.header("Retry-After", String(decision.resetSeconds));
    throw new TooManyRequestsError(decision.resetSeconds);
  }
}

/** Limits every request by the caller's address, or its /64 network for IPv6. */
export function rateLimitByIp(limiter: RateLimiter, perMinute: number): MiddlewareHandler<AppEnv> {
  return createMiddleware<AppEnv>(async (c, next) => {
    enforce(c, await limiter(`ip:${rateLimitAddressOf(c.get("clientIp"))}`, perMinute));
    await next();
  });
}

/** Limits authenticated requests by user, or by API key, on top of the address limit. */
export function rateLimitByCaller(limiter: RateLimiter, perMinute: number): MiddlewareHandler<AppEnv> {
  return createMiddleware<AppEnv>(async (c, next) => {
    const principal = c.get("principal");
    if (principal) enforce(c, await limiter(rateLimitKeyOf(principal), perMinute));
    await next();
  });
}

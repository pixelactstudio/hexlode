import type { MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";

import type { ClientIpHeader } from "@hexlode/auth/client-ip";
import { readClientIp } from "@hexlode/auth/client-ip";

import type { AppEnv } from "../lib/hono";

const UNKNOWN_CLIENT = "unknown";

/**
 * The caller's address, for rate limits. A proxy header counts only when the deployment names it,
 * because anyone can send one; otherwise the connection's peer address is used.
 */
export function clientIp(trustedHeader: ClientIpHeader | undefined): MiddlewareHandler<AppEnv> {
  return createMiddleware<AppEnv>(async (c, next) => {
    const fromProxy = trustedHeader ? readClientIp(c.req.raw.headers, trustedHeader) : null;
    c.set("clientIp", fromProxy ?? c.env?.clientAddress ?? UNKNOWN_CLIENT);
    await next();
  });
}

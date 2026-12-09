import type { MiddlewareHandler } from "hono";
import { isIP } from "node:net";
import { createMiddleware } from "hono/factory";

import type { ClientIpHeader } from "@hexlode/auth/client-ip";
import { readClientIp, RESOLVED_CLIENT_IP_HEADER } from "@hexlode/auth/client-ip";

import type { AppEnv } from "../lib/hono";

const UNKNOWN_CLIENT = "unknown";

export interface ClientIpSettings {
  /** The header a proxy in front of the API overwrites with the caller's address, if any. */
  header: ClientIpHeader | undefined;
  /** Proxies that append to `x-forwarded-for`, counted from the API outwards. */
  trustedProxies: number;
}

/**
 * The caller's address, for rate limits. A proxy header counts only when the deployment names it,
 * because anyone can send one; otherwise the connection's peer address is used.
 */
export function clientIp({ header, trustedProxies }: ClientIpSettings): MiddlewareHandler<AppEnv> {
  return createMiddleware<AppEnv>(async (c, next) => {
    const fromProxy = header ? readClientIp(c.req.raw.headers, header, trustedProxies) : null;
    c.set("clientIp", fromProxy ?? c.env?.clientAddress ?? UNKNOWN_CLIENT);
    await next();
  });
}

/**
 * The request as Better Auth gets it: carrying the address the API resolved in
 * `RESOLVED_CLIENT_IP_HEADER`, and never a copy of that header the client sent.
 */
export function withResolvedClientIp(request: Request, address: string): Request {
  const headers = new Headers(request.headers);
  headers.delete(RESOLVED_CLIENT_IP_HEADER);
  if (isIP(address) !== 0) headers.set(RESOLVED_CLIENT_IP_HEADER, address);
  return new Request(request, { headers });
}

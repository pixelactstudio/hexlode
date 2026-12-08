import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";

import { API_KEY_HEADER, REQUEST_ID_HEADER } from "../constants";
import { ForbiddenError } from "../lib/errors";
import type { AppEnv } from "../lib/hono";

const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);
const CROSS_SITE_FETCH = "cross-site";

/** Module downloads are public, content-addressed bytes that any site may fetch, without cookies. */
const PUBLIC_DOWNLOAD_PATH = /^\/v1\/hub\/nodes\/[0-9a-f]{64}\/module$/;

export function isPublicDownloadPath(path: string): boolean {
  return PUBLIC_DOWNLOAD_PATH.test(path);
}

const sharedCorsOptions = {
  allowHeaders: ["Content-Type", "Authorization", API_KEY_HEADER],
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  exposeHeaders: ["Content-Length", "ETag", "Retry-After", REQUEST_ID_HEADER],
  maxAge: 600,
};

/**
 * CORS for the web apps, with credentials, and an open policy without credentials for module
 * downloads. Origins outside `WEB_ORIGINS` get no CORS headers, so browsers refuse their reads.
 */
export function apiCors(webOrigins: readonly string[]): MiddlewareHandler<AppEnv> {
  const credentialed = cors({ ...sharedCorsOptions, origin: [...webOrigins], credentials: true });
  const open = cors({
    ...sharedCorsOptions,
    allowMethods: ["GET", "HEAD", "OPTIONS"],
    origin: "*",
    credentials: false,
  });
  return createMiddleware<AppEnv>(async (c, next) =>
    isPublicDownloadPath(c.req.path) ? open(c, next) : credentialed(c, next),
  );
}

/**
 * Rejects writes a browser sends from another site, which CORS alone does not stop because a simple
 * request still reaches the server. Requests with no `Origin` and no cross-site fetch metadata, such
 * as the CLI's, pass and authenticate with an API key.
 */
export function unsafeRequestOriginGuard(webOrigins: readonly string[]): MiddlewareHandler<AppEnv> {
  const allowed: ReadonlySet<string> = new Set(webOrigins);
  return createMiddleware<AppEnv>(async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();
    const origin = c.req.header("origin");
    const rejected = origin ? !allowed.has(origin) : c.req.header("sec-fetch-site") === CROSS_SITE_FETCH;
    if (rejected) throw new ForbiddenError("Cross-origin request rejected");
    return next();
  });
}

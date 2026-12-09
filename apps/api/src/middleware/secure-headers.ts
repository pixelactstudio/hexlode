import { createMiddleware } from "hono/factory";
import { secureHeaders } from "hono/secure-headers";

const CROSS_ORIGIN_RESOURCE_POLICY = "cross-origin-resource-policy";

/** The API serves JSON and module bytes only: nothing it returns may run, frame or load anything. */
const apiSecureHeaders = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'none'"],
    frameAncestors: ["'none'"],
    baseUri: ["'none'"],
    formAction: ["'none'"],
  },
  xFrameOptions: "DENY",
  xContentTypeOptions: "nosniff",
  strictTransportSecurity: "max-age=31536000; includeSubDomains",
  referrerPolicy: "no-referrer",
  xDnsPrefetchControl: "off",
  crossOriginOpenerPolicy: "same-origin",
  crossOriginResourcePolicy: false,
  removePoweredBy: true,
});

/**
 * Responses are same-origin resources unless a route says otherwise, as the public module download
 * does so that other sites can fetch content-addressed modules.
 */
const defaultResourcePolicy = createMiddleware(async (c, next) => {
  await next();
  if (!c.res.headers.has(CROSS_ORIGIN_RESOURCE_POLICY)) c.res.headers.set(CROSS_ORIGIN_RESOURCE_POLICY, "same-origin");
});

export const strictSecureHeaders = [apiSecureHeaders, defaultResourcePolicy] as const;

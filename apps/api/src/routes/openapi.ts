import { OPENAPI_TAGS } from "@hexlode/api-contract/lib/openapi-tags";

import type { Router } from "../lib/hono";

const SESSION_COOKIE = "better-auth.session_token";

/**
 * Serves the OpenAPI 3.1 document built from the contract routes the app mounts. It is built on the
 * first request, after every route is registered.
 */
export function mountOpenApi(app: Router, revision: string) {
  app.openAPIRegistry.registerComponent("securitySchemes", "cookieAuth", {
    type: "apiKey",
    in: "cookie",
    name: SESSION_COOKIE,
    description: "The session cookie from signing in on the web app; `__Secure-` prefixed over https.",
  });
  app.openAPIRegistry.registerComponent("securitySchemes", "apiKeyAuth", {
    type: "http",
    scheme: "bearer",
    description: "An API key (`hxl_…`) from `/v1/keys`, as a bearer token or in the `x-api-key` header.",
  });

  let document: ReturnType<Router["getOpenAPI31Document"]> | undefined;
  app.get("/openapi.json", (c) => {
    document ??= app.getOpenAPI31Document({
      openapi: "3.1.0",
      info: { title: "Hexlode API", version: revision },
      tags: [...OPENAPI_TAGS],
    });
    c.header("Cache-Control", "public, max-age=300");
    return c.json(document);
  });
}

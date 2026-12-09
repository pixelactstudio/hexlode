import { createMiddleware } from "hono/factory";

import { REQUEST_ID_HEADER } from "../constants";
import type { AppEnv } from "../lib/hono";

/** Every response carries a fresh id that also appears in the request's log line. */
export const requestId = createMiddleware<AppEnv>(async (c, next) => {
  const id = crypto.randomUUID();
  c.set("requestId", id);
  c.header(REQUEST_ID_HEADER, id);
  await next();
});

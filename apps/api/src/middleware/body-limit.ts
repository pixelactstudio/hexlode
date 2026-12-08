import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";

import { HUB_NODES_BASE_PATH } from "@hexlode/api-contract/hub/hub-nodes.contract";

import { JSON_BODY_MAX_BYTES, UPLOAD_BODY_MAX_BYTES } from "../constants";
import { PayloadTooLargeError } from "../lib/errors";
import type { AppEnv } from "../lib/hono";

const limitedTo = (maxSize: number) =>
  bodyLimit({
    maxSize,
    onError: () => {
      throw new PayloadTooLargeError(maxSize);
    },
  });

const jsonLimit = limitedTo(JSON_BODY_MAX_BYTES);
const uploadLimit = limitedTo(UPLOAD_BODY_MAX_BYTES);

/**
 * Bounds every body, whether or not it states its length. Only the custom node upload may exceed the
 * JSON limit; Bun's `maxRequestBodySize` caps everything at the upload limit before this runs.
 */
export const requestBodyLimit = createMiddleware<AppEnv>(async (c, next) => {
  const isUpload = c.req.method === "POST" && c.req.path === HUB_NODES_BASE_PATH;
  return isUpload ? uploadLimit(c, next) : jsonLimit(c, next);
});

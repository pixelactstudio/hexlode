import type { MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";

import { BadRequestError } from "../lib/errors";
import type { AppEnv } from "../lib/hono";

const MULTIPART = "multipart/form-data";
const URL_ENCODED = "application/x-www-form-urlencoded";
const BOUNDARY_PATTERN = /;\s*boundary=(?:"([^"]+)"|([^\s;]+))/i;
const AMPERSAND = 0x26;

/** How often `needle` occurs in `bytes`, counting no further than `stopAfter`. */
function occurrences(bytes: Buffer, needle: Buffer | number, stopAfter: number) {
  let count = 0;
  let from = bytes.indexOf(needle);
  while (from !== -1 && count <= stopAfter) {
    count += 1;
    from = bytes.indexOf(needle, from + 1);
  }
  return count;
}

/**
 * Refuses a form body with more than `maxParts` parts before it is parsed, by counting delimiters
 * in the raw bytes: a multipart boundary line ends each part and the form, and `&` separates
 * URL-encoded fields. The body limit has already bounded the bytes, and the form validator reads
 * the same cached bytes afterwards, so counting costs no copy. Other bodies pass on to the validator.
 */
export function limitFormParts(maxParts: number): MiddlewareHandler<AppEnv> {
  return createMiddleware<AppEnv>(async (c, next) => {
    const contentType = c.req.header("content-type") ?? "";
    const mediaType = contentType.split(";")[0]?.trim().toLowerCase();
    let parts = 0;
    if (mediaType === MULTIPART) {
      const match = BOUNDARY_PATTERN.exec(contentType);
      const boundary = match?.[1] ?? match?.[2];
      if (boundary) {
        const bytes = Buffer.from(await c.req.arrayBuffer());
        // The closing delimiter is one occurrence more than the parts.
        parts = occurrences(bytes, Buffer.from(`--${boundary}`), maxParts + 1) - 1;
      }
    } else if (mediaType === URL_ENCODED) {
      const bytes = Buffer.from(await c.req.arrayBuffer());
      parts = bytes.byteLength === 0 ? 0 : occurrences(bytes, AMPERSAND, maxParts) + 1;
    }
    if (parts > maxParts) {
      throw new BadRequestError(`A form here holds at most ${maxParts} parts`, "TOO_MANY_PARTS");
    }
    await next();
  });
}

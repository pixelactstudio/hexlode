import type { z } from "zod";

import { BadRequestError } from "./errors";

/** Cursors are opaque to clients: base64url JSON that the API validates again when it comes back. */
export function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

export function decodeCursor<Schema extends z.ZodType>(cursor: string, schema: Schema): z.output<Schema> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw new BadRequestError("Invalid cursor", "INVALID_CURSOR");
  }
  const parsed = schema.safeParse(decoded);
  if (!parsed.success) throw new BadRequestError("Invalid cursor", "INVALID_CURSOR");
  return parsed.data;
}

/** A `LIKE` pattern that matches the text anywhere, with the caller's wildcards taken literally. */
export function containsPattern(text: string): string {
  return `%${text.replaceAll(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

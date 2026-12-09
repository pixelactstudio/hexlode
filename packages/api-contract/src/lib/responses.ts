import type { z } from "@hono/zod-openapi";

import { ErrorResponseSchema } from "./error-response";

const ERROR_DESCRIPTIONS = {
  400: "Validation failed",
  401: "Authentication required",
  403: "Forbidden",
  404: "Resource not found",
  409: "Conflict",
  411: "Content-Length required",
  413: "Request too large",
  429: "Too many requests",
  500: "Internal server error",
  503: "Service unavailable",
} as const;

export type ErrorStatus = keyof typeof ERROR_DESCRIPTIONS;

export function jsonContent<Schema extends z.ZodType>(schema: Schema, description: string) {
  return {
    description,
    content: { "application/json": { schema } },
  };
}

export function jsonBody<Schema extends z.ZodType>(schema: Schema) {
  return { content: { "application/json": { schema } }, required: true };
}

/** Error responses for a route; every route can also answer 429 and 500. */
export function errorResponses(...codes: ErrorStatus[]) {
  const content = { "application/json": { schema: ErrorResponseSchema } };
  const allCodes = [...new Set<ErrorStatus>([...codes, 429, 500])];
  return Object.fromEntries(
    allCodes.map((code) => [code, { description: ERROR_DESCRIPTIONS[code], content }] as const),
  );
}

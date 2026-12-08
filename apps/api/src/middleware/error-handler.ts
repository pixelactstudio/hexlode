import type { Context, ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import { ZodError } from "zod";

import type { ErrorResponse } from "@hexlode/api-contract/lib/error-response";
import { APIError } from "@hexlode/auth";

import {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PayloadTooLargeError,
  TooManyRequestsError,
  UnauthorizedError,
  ValidationError,
} from "../lib/errors";
import type { AppEnv } from "../lib/hono";
import type { Logger } from "../lib/logger";
import { describeError } from "../lib/logger";

/** Better Auth errors the caller may learn about, mapped to the API's own generic errors. */
const PUBLIC_AUTH_ERRORS: Partial<Record<number, () => AppError>> = {
  400: () => new BadRequestError(),
  401: () => new UnauthorizedError(),
  403: () => new ForbiddenError(),
  404: () => new NotFoundError(),
  409: () => new ConflictError("CONFLICT", "Conflict"),
  429: () => new TooManyRequestsError(60),
};

function toPublicError(error: Error): AppError | null {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) return new ValidationError(error);
  if (error instanceof HTTPException) {
    if (error.status === 400) return new BadRequestError("Malformed request body");
    if (error.status === 413) return new PayloadTooLargeError();
  }
  if (error instanceof APIError) return PUBLIC_AUTH_ERRORS[error.statusCode]?.() ?? null;
  return null;
}

function respond(c: Context<AppEnv>, error: AppError) {
  if (error instanceof TooManyRequestsError) c.header("Retry-After", String(error.retryAfterSeconds));
  const body: ErrorResponse = {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    },
  };
  return c.json(body, error.status);
}

/**
 * Turns every thrown error into the error envelope. Unexpected errors answer a bare 500 and are
 * logged by name, code and stack frames only, never by message.
 */
export function createErrorHandler(logger: Logger): ErrorHandler<AppEnv> {
  return (error, c) => {
    const publicError = toPublicError(error);
    if (publicError && publicError.status < 500) return respond(c, publicError);
    logger.error("request_failed", {
      requestId: c.get("requestId"),
      method: c.req.method,
      route: routePath(c, -1),
      ...describeError(error),
    });
    return respond(c, publicError ?? new AppError(500, "INTERNAL_ERROR", "Internal server error"));
  };
}

export const notFoundHandler: NotFoundHandler<AppEnv> = (c) => respond(c, new NotFoundError("Route"));

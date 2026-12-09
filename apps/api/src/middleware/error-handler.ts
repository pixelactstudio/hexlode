import type { Context, ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import { ZodError } from "zod";

import type { ErrorResponse } from "@hexlode/api-contract/lib/error-response";
import { APIError } from "@hexlode/auth";
import type { ServerReports } from "@hexlode/server-reports";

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

export interface ErrorReporting {
  /** Where unexpected errors go: PostHog error tracking, or nowhere when it is off. */
  reports?: Pick<ServerReports, "captureException">;
  /** The running revision, added to every report. */
  revision?: string;
}

/**
 * Turns every thrown error into the error envelope. Unexpected errors, the 5xx ones, answer a bare
 * 500 or their own status, are logged by name, code and stack frames only, never by message, and
 * go to PostHog error tracking with the request id, route, status and revision. Nothing about the
 * caller is sent: no address, headers, cookies, body or user.
 */
export function createErrorHandler(logger: Logger, reporting: ErrorReporting = {}): ErrorHandler<AppEnv> {
  return (error, c) => {
    const publicError = toPublicError(error);
    if (publicError && publicError.status < 500) return respond(c, publicError);
    const answer = publicError ?? new AppError(500, "INTERNAL_ERROR", "Internal server error");
    const route = routePath(c, -1);
    logger.error("request_failed", {
      requestId: c.get("requestId"),
      method: c.req.method,
      route,
      ...describeError(error),
    });
    reporting.reports?.captureException(error, {
      requestId: c.get("requestId"),
      method: c.req.method,
      route,
      status: answer.status,
      revision: reporting.revision,
    });
    return respond(c, answer);
  };
}

export const notFoundHandler: NotFoundHandler<AppEnv> = (c) => respond(c, new NotFoundError("Route"));

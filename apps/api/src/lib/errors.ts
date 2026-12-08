import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ZodError } from "zod";

/**
 * An error the API answers with as `{ error: { code, message, details? } }`. Messages are written for
 * the caller and never carry internal state, ids of other people's records or credentials.
 */
export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly details: unknown;

  constructor(status: ContentfulStatusCode, code: string, message: string, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
}

export class ValidationError extends AppError {
  constructor(error: ZodError) {
    const issues: ValidationIssue[] = error.issues.slice(0, 20).map((issue) => ({
      path: issue.path.map(String).join("."),
      code: issue.code,
      message: issue.message,
    }));
    super(400, "VALIDATION_FAILED", "Validation failed", { issues });
  }
}

export class BadRequestError extends AppError {
  constructor(message = "Malformed request", code = "BAD_REQUEST") {
    super(400, code, message);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required") {
    super(401, "UNAUTHORIZED", message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Forbidden") {
    super(403, "FORBIDDEN", message);
  }
}

export class NotFoundError extends AppError {
  constructor(resource = "Resource") {
    super(404, "NOT_FOUND", `${resource} not found`);
  }
}

export class ConflictError extends AppError {
  constructor(code: string, message: string) {
    super(409, code, message);
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(maxBytes?: number) {
    const limit = maxBytes === undefined ? "the limit" : `${maxBytes} bytes`;
    super(413, "PAYLOAD_TOO_LARGE", `Request body is larger than ${limit}`);
  }
}

export class TooManyRequestsError extends AppError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, code = "RATE_LIMITED", message = "Too many requests") {
    super(429, code, message);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "Service unavailable", code = "UNAVAILABLE") {
    super(503, code, message);
  }
}

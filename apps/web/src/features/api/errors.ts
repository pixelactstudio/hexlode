import { ErrorResponseSchema } from "@hexlode/api-contract/client";

import { API_ERROR_MESSAGE_MAX_LENGTH, CLIENT_ERROR_CODES } from "#/features/api/constants";
import { authErrorSchema } from "#/features/api/validators";

/** Sentences for answers that carry no message of their own. */
const STATUS_MESSAGES: Record<number, string> = {
  400: "The request was not accepted.",
  401: "Sign in to continue.",
  403: "You are not allowed to do that.",
  404: "Not found.",
  409: "That conflicts with something that already exists.",
  413: "That is too large.",
  429: "Too many requests. Wait a minute and try again.",
  503: "The service is unavailable. Try again later.",
};

const FALLBACK_MESSAGE = "Something went wrong. Try again later.";

/**
 * A failed API call: the HTTP status (0 when no answer arrived), the API's stable error code and a
 * sentence for people. Codes from the API are upper snake case, such as `NOT_FOUND`; failures
 * before an answer use the codes in `CLIENT_ERROR_CODES`.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  /** From the answer's `Retry-After`: seconds until trying again can work, or null. */
  readonly retryAfterSeconds: number | null;

  constructor({
    status,
    code,
    message,
    details,
    retryAfterSeconds = null,
  }: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    retryAfterSeconds?: number | null;
  }) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  /** The caller has to sign in first. */
  get isUnauthorized() {
    return this.status === 401;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Seconds from a `Retry-After` value: a whole number of seconds or an HTTP date. Null when it is
 * missing or unreadable.
 */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (/^\d{1,10}$/.test(trimmed)) return Number(trimmed);
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - now) / 1000));
}

/** Something that reads as an HTML tag, comment or doctype. */
const MARKUP = /<\s*[a-z!/?]/i;

/**
 * A server's message when it is a plain sentence people can read, or null. A proxy or a fault
 * can put markup or a page of text in an error, and neither is shown.
 */
export function readableServerMessage(message: string | undefined): string | null {
  const trimmed = message?.trim() ?? "";
  if (trimmed === "" || trimmed.length > API_ERROR_MESSAGE_MAX_LENGTH || MARKUP.test(trimmed)) return null;
  return trimmed;
}

/** The API's message when it is readable, otherwise the app's own for the status. */
function readableMessage(message: string, status: number): string {
  return readableServerMessage(message) ?? STATUS_MESSAGES[status] ?? FALLBACK_MESSAGE;
}

/** Turns an error answer into an ApiError, from the API's envelope when the body is one. */
export function errorFromResponse(status: number, text: string, retryAfter: string | null = null): ApiError {
  const retryAfterSeconds = parseRetryAfter(retryAfter);
  const body = parseJson(text);
  const envelope = ErrorResponseSchema.safeParse(body);
  if (envelope.success) {
    const { code, message, details } = envelope.data.error;
    return new ApiError({ status, code, message: readableMessage(message, status), details, retryAfterSeconds });
  }
  const auth = authErrorSchema.safeParse(body);
  if (auth.success) {
    return new ApiError({
      status,
      code: auth.data.code ?? `HTTP_${status}`,
      message: readableMessage(auth.data.message, status),
      retryAfterSeconds,
    });
  }
  return new ApiError({
    status,
    code: `HTTP_${status}`,
    message: STATUS_MESSAGES[status] ?? FALLBACK_MESSAGE,
    retryAfterSeconds,
  });
}

export function networkError() {
  return new ApiError({
    status: 0,
    code: CLIENT_ERROR_CODES.network,
    message: "Could not reach the server. Check the connection and try again.",
  });
}

export function timeoutError() {
  return new ApiError({
    status: 0,
    code: CLIENT_ERROR_CODES.timeout,
    message: "The server took too long to answer. Try again.",
  });
}

export function abortedError() {
  return new ApiError({ status: 0, code: CLIENT_ERROR_CODES.aborted, message: "The request was cancelled." });
}

/** A call the client refuses to send, such as one to a path outside the API's origin. */
export function invalidRequestError() {
  return new ApiError({
    status: 0,
    code: CLIENT_ERROR_CODES.invalidRequest,
    message: "This request cannot be sent to the server.",
  });
}

export function invalidResponseError() {
  return new ApiError({
    status: 0,
    code: CLIENT_ERROR_CODES.invalidResponse,
    message: "The server sent an answer this version of Hexlode cannot read.",
  });
}

/** Any thrown value as an ApiError, for code that shows or counts failures. */
export function toApiError(reason: unknown): ApiError {
  if (reason instanceof ApiError) return reason;
  return new ApiError({
    status: 0,
    code: "UNKNOWN",
    message: reason instanceof Error && reason.message ? reason.message : FALLBACK_MESSAGE,
  });
}

/** An error code in the form analytics accepts: lower snake case, at most 40 characters. */
export function analyticsErrorCode(reason: unknown): string {
  const code = toApiError(reason)
    .code.toLowerCase()
    .replaceAll(/[^a-z0-9_]/g, "_")
    .slice(0, 40);
  return code || "unknown";
}

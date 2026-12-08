import { ErrorResponseSchema } from '@hexlode/api-contract/client'

import { CLIENT_ERROR_CODES } from '#/features/api/constants'
import { authErrorSchema } from '#/features/api/validators'

/** Sentences for answers that carry no message of their own. */
const STATUS_MESSAGES: Record<number, string> = {
  400: 'The request was not accepted.',
  401: 'Sign in to continue.',
  403: 'You are not allowed to do that.',
  404: 'Not found.',
  409: 'That conflicts with something that already exists.',
  413: 'That is too large.',
  429: 'Too many requests. Wait a minute and try again.',
  503: 'The service is unavailable. Try again later.',
}

const FALLBACK_MESSAGE = 'Something went wrong. Try again later.'

/**
 * A failed API call: the HTTP status (0 when no answer arrived), the API's stable error code and a
 * sentence for people. Codes from the API are upper snake case, such as `NOT_FOUND`; failures
 * before an answer use the codes in `CLIENT_ERROR_CODES`.
 */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: unknown

  constructor({
    status,
    code,
    message,
    details,
  }: {
    status: number
    code: string
    message: string
    details?: unknown
  }) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }

  /** The caller has to sign in first. */
  get isUnauthorized() {
    return this.status === 401
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Turns an error answer into an ApiError, from the API's envelope when the body is one. */
export function errorFromResponse(status: number, text: string): ApiError {
  const body = parseJson(text)
  const envelope = ErrorResponseSchema.safeParse(body)
  if (envelope.success) {
    const { code, message, details } = envelope.data.error
    return new ApiError({ status, code, message, details })
  }
  const auth = authErrorSchema.safeParse(body)
  if (auth.success) {
    return new ApiError({ status, code: auth.data.code ?? `HTTP_${status}`, message: auth.data.message })
  }
  return new ApiError({ status, code: `HTTP_${status}`, message: STATUS_MESSAGES[status] ?? FALLBACK_MESSAGE })
}

export function networkError() {
  return new ApiError({
    status: 0,
    code: CLIENT_ERROR_CODES.network,
    message: 'Could not reach the server. Check the connection and try again.',
  })
}

export function timeoutError() {
  return new ApiError({
    status: 0,
    code: CLIENT_ERROR_CODES.timeout,
    message: 'The server took too long to answer. Try again.',
  })
}

export function abortedError() {
  return new ApiError({ status: 0, code: CLIENT_ERROR_CODES.aborted, message: 'The request was cancelled.' })
}

export function invalidResponseError() {
  return new ApiError({
    status: 0,
    code: CLIENT_ERROR_CODES.invalidResponse,
    message: 'The server sent an answer this version of Hexlode cannot read.',
  })
}

/** Any thrown value as an ApiError, for code that shows or counts failures. */
export function toApiError(reason: unknown): ApiError {
  if (reason instanceof ApiError) return reason
  return new ApiError({
    status: 0,
    code: 'UNKNOWN',
    message: reason instanceof Error && reason.message ? reason.message : FALLBACK_MESSAGE,
  })
}

/** An error code in the form analytics accepts: lower snake case, at most 40 characters. */
export function analyticsErrorCode(reason: unknown): string {
  const code = toApiError(reason)
    .code.toLowerCase()
    .replaceAll(/[^a-z0-9_]/g, '_')
    .slice(0, 40)
  return code || 'unknown'
}

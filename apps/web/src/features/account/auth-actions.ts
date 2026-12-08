import type { AuthClient, SocialProvider } from '@hexlode/auth/client'

import { analyticsErrorCode, ApiError } from '#/features/api/errors'
import { track } from '#/features/usage/usage'

/** What Better Auth's client returns when a call fails. */
interface AuthClientError {
  code?: string | undefined
  message?: string | undefined
  status: number
  statusText: string
}

export type AuthActionResult = { ok: true } | { ok: false; error: ApiError | null }

/** The person closed the browser's passkey prompt; nothing went wrong. */
const CANCELLED_CODES = new Set(['AUTH_CANCELLED', 'ERROR_CEREMONY_ABORTED'])

const FALLBACK_MESSAGES: Record<number, string> = {
  404: 'This sign-in method is not available on this server.',
  429: 'Too many attempts. Wait a minute and try again.',
}

/** A Better Auth client error as an ApiError, or null when the person cancelled. */
export function authError(error: AuthClientError): ApiError | null {
  const code = error.code ?? `HTTP_${error.status}`
  if (CANCELLED_CODES.has(code)) return null
  return new ApiError({
    status: error.status,
    code,
    message: FALLBACK_MESSAGES[error.status] ?? error.message ?? 'Sign-in did not work. Try again.',
  })
}

/** Runs a Better Auth call and turns a thrown error, such as no network, into a result. */
async function settle(
  run: () => Promise<{ error: AuthClientError | null }>,
): Promise<AuthActionResult> {
  try {
    const { error } = await run()
    return error ? { ok: false, error: authError(error) } : { ok: true }
  } catch {
    return {
      ok: false,
      error: new ApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Could not reach the server. Check the connection and try again.',
      }),
    }
  }
}

function report(
  action: 'sign_in' | 'sign_out' | 'add_passkey',
  method: SocialProvider | 'passkey' | undefined,
  result: AuthActionResult,
) {
  if (!result.ok && result.error === null) return
  track('account_action', {
    action,
    ...(method ? { method } : {}),
    result: result.ok ? 'ok' : 'error',
    ...(result.ok ? {} : { errorCode: analyticsErrorCode(result.error) }),
  })
}

/**
 * Starts signing in with GitHub or Google. On success the browser leaves for the provider and
 * comes back to `returnTo`; the result only arrives when that cannot start.
 */
export async function signInWithProvider(auth: AuthClient, provider: SocialProvider, returnTo: string) {
  const result = await settle(() =>
    auth.signIn.social({ provider, callbackURL: returnTo, errorCallbackURL: returnTo }),
  )
  report('sign_in', provider, result)
  return result
}

export async function signInWithPasskey(auth: AuthClient) {
  const result = await settle(() => auth.signIn.passkey())
  report('sign_in', 'passkey', result)
  return result
}

/** Registers a passkey on this device for the signed-in person. */
export async function addPasskey(auth: AuthClient) {
  const result = await settle(() => auth.passkey.addPasskey())
  report('add_passkey', undefined, result)
  return result
}

export async function signOut(auth: AuthClient) {
  const result = await settle(() => auth.signOut())
  report('sign_out', undefined, result)
  return result
}

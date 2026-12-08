import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient as createBetterAuthClient } from "better-auth/react";

import { AUTH_BASE_PATH } from "./constants";

export { AUTH_BASE_PATH, SOCIAL_PROVIDERS, type SocialProvider } from "./constants";

export interface CreateAuthClientOptions {
  /** Replaces the global `fetch`, for tests. */
  fetch?: typeof fetch;
}

/**
 * The browser side of `@hexlode/auth`: social sign-in, passkeys and sign-out against the API at
 * `baseURL` (an origin such as `https://api.hexlode.app`). Session cookies live on the API host, so
 * every request carries credentials. API keys are managed through the API's `/v1/keys` routes, not
 * through Better Auth, so the API key client plugin is not needed here.
 */
export function createAuthClient(baseURL: string, options: CreateAuthClientOptions = {}) {
  return createBetterAuthClient({
    baseURL,
    basePath: AUTH_BASE_PATH,
    fetchOptions: {
      credentials: "include",
      ...(options.fetch ? { customFetchImpl: options.fetch } : {}),
    },
    plugins: [passkeyClient()],
  });
}

export type AuthClient = ReturnType<typeof createAuthClient>;

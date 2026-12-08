import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient as createBetterAuthClient } from "better-auth/react";

import { AUTH_BASE_PATH } from "./paths";

export { AUTH_BASE_PATH } from "./paths";

/** The social sign-in methods the server can offer; each is on only when the API has its keys. */
export const SOCIAL_PROVIDERS = ["github", "google"] as const;

export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];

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

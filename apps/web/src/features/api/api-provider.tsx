import { type ReactNode, useMemo } from "react";

import type { AuthClient } from "@hexlode/auth/client";

import { ApiContext } from "#/features/api/api-context";
import { createApiClient } from "#/features/api/client";
import type { ApiConnection } from "#/features/api/types";
import { parseApiOrigin } from "#/features/api/validators";

/**
 * Connects the app to the API at `apiUrl`. Without a valid origin it provides null, so every Hub,
 * account and sign-in surface stays hidden and nothing calls the network for them.
 */
export function ApiProvider({
  apiUrl,
  fetch,
  children,
}: {
  apiUrl: string | undefined;
  /** Replaces the global `fetch`, for tests. */
  fetch?: typeof globalThis.fetch;
  children: ReactNode;
}) {
  const baseUrl = parseApiOrigin(apiUrl);
  const connection = useMemo<ApiConnection | null>(() => {
    if (!baseUrl) return null;
    let auth: Promise<AuthClient> | null = null;
    const loadAuth = () => {
      auth ??= import("@hexlode/auth/client").then(({ createAuthClient }) =>
        createAuthClient(baseUrl, fetch ? { fetch } : {}),
      );
      return auth;
    };
    return { baseUrl, client: createApiClient({ baseUrl, fetch }), loadAuth };
  }, [baseUrl, fetch]);
  return <ApiContext value={connection}>{children}</ApiContext>;
}

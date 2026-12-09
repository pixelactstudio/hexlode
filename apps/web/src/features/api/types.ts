import type { AuthClient } from "@hexlode/auth/client";

import type { ApiClient } from "#/features/api/client";

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type QueryValue = string | number | undefined;

export interface ApiRequestOptions {
  method?: HttpMethod;
  query?: Record<string, QueryValue>;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as multipart form data instead of `body`, such as a file upload. */
  form?: FormData;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ApiClientOptions {
  /** The API's origin, such as `https://api.hexlode.app`. */
  baseUrl: string;
  /** Replaces the global `fetch`, for tests. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** What the app knows about the API when one is configured: its address and both clients. */
export interface ApiConnection {
  baseUrl: string;
  client: ApiClient;
  /**
   * Better Auth's client, loaded on first use so pages that never sign in do not download it.
   * Every call returns the same client.
   */
  loadAuth: () => Promise<AuthClient>;
}

/** The person signed in to the API, as the session route reports them. */
export interface SignedInUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

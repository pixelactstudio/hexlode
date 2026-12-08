/** The caller behind a request, resolved once by the principal middleware. */
export type Principal =
  | { kind: "session"; userId: string; name: string }
  | { kind: "api-key"; userId: string; name: string; keyId: string };

/** The key the per-caller rate limit counts under: one budget per user, and one per API key. */
export function rateLimitKeyOf(principal: Principal): string {
  return principal.kind === "api-key" ? `key:${principal.keyId}` : `user:${principal.userId}`;
}

/** The credential a request carries for an API key: `Authorization: Bearer hxl_…` or `x-api-key`. */
export function readApiKeyCredential(headers: Headers, apiKeyHeader: string): string | null {
  const authorization = headers.get("authorization");
  if (authorization) {
    const [scheme, value, ...rest] = authorization.trim().split(/\s+/);
    if (scheme?.toLowerCase() === "bearer" && value && rest.length === 0) return value;
  }
  const direct = headers.get(apiKeyHeader)?.trim();
  return direct ? direct : null;
}

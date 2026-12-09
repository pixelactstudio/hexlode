import type { BetterAuthPlugin } from "better-auth";

/**
 * The Better Auth endpoints reachable over HTTP. Everything else Better Auth and its plugins
 * register answers 404 from outside; the API calls those endpoints on the server only. API keys in
 * particular are managed through `/v1/keys`, never through Better Auth's own routes.
 */
export const PUBLIC_AUTH_HTTP_PATHS = [
  "/ok",
  "/error",
  "/get-session",
  "/sign-out",
  "/sign-in/social",
  "/callback/:id",
  "/list-accounts",
  "/link-social",
  "/unlink-account",
  "/update-user",
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/generate-authenticate-options",
  "/passkey/verify-authentication",
  "/passkey/list-user-passkeys",
  "/passkey/update-passkey",
  "/passkey/delete-passkey",
] as const;

const DEFAULT_AUTH_BASE_PATH = "/api/auth";
const PATH_PARAMETER_PATTERN = /:[^/]+/g;
const REGEXP_SPECIAL_CHARACTERS = /[.*+?^${}()|[\]\\]/g;
const TRAILING_SLASHES = /\/+$/;

function compilePathTemplate(template: string): RegExp {
  const segments = template
    .split(PATH_PARAMETER_PATTERN)
    .map((segment) => segment.replace(REGEXP_SPECIAL_CHARACTERS, "\\$&"));
  return new RegExp(`^${segments.join("[^/]+")}$`);
}

const PUBLIC_PATH_MATCHERS = PUBLIC_AUTH_HTTP_PATHS.map(compilePathTemplate);

/** Whether a path relative to the auth base path, such as `/sign-in/social`, is reachable over HTTP. */
export function isPublicAuthHttpPath(relativePath: string): boolean {
  return PUBLIC_PATH_MATCHERS.some((matcher) => matcher.test(relativePath));
}

/** The path of an auth request relative to the auth base path, without a trailing slash. */
export function readAuthRelativePath(requestUrl: string, basePath: string = DEFAULT_AUTH_BASE_PATH): string {
  const { pathname } = new URL(requestUrl);
  const relativePath = pathname.startsWith(`${basePath}/`) ? pathname.slice(basePath.length) : pathname;
  return relativePath.length > 1 ? relativePath.replace(TRAILING_SLASHES, "") : relativePath;
}

/** The API's error envelope, so blocked auth paths look like any other missing route. */
function notFoundResponse() {
  return Response.json({ error: { code: "NOT_FOUND", message: "Not found" } }, { status: 404 });
}

/** A Better Auth plugin that answers 404 to every HTTP request outside the allowlist. */
export function authPolicy() {
  return {
    id: "hexlode-auth-policy",
    onRequest: (request, context) => {
      const relativePath = readAuthRelativePath(request.url, context.options.basePath ?? DEFAULT_AUTH_BASE_PATH);
      if (isPublicAuthHttpPath(relativePath)) return Promise.resolve(undefined);
      return Promise.resolve({ response: notFoundResponse() });
    },
  } satisfies BetterAuthPlugin;
}

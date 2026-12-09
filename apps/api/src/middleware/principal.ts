import type { MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";

import type { Auth } from "@hexlode/auth";
import { looksLikeApiKey } from "@hexlode/auth";
import { eq } from "@hexlode/database";
import type { Database } from "@hexlode/database/client";
import { user } from "@hexlode/database/schema";

import { API_KEY_HEADER } from "../constants";
import { ForbiddenError, TooManyRequestsError, UnauthorizedError } from "../lib/errors";
import type { AppEnv } from "../lib/hono";
import type { Principal } from "../lib/principal";
import { readApiKeyCredential } from "../lib/principal";

/** The code Better Auth reports when a key has used up its own request budget. */
const API_KEY_RATE_LIMITED = "RATE_LIMITED";
const DEFAULT_KEY_RETRY_SECONDS = 60;

function retrySecondsOf(details: unknown): number {
  const tryAgainIn = (details as { tryAgainIn?: unknown } | null | undefined)?.tryAgainIn;
  return typeof tryAgainIn === "number" && tryAgainIn > 0 ? Math.ceil(tryAgainIn / 1000) : DEFAULT_KEY_RETRY_SECONDS;
}

async function principalFromApiKey(auth: Auth, database: Database, credential: string): Promise<Principal> {
  if (!looksLikeApiKey(credential)) throw new UnauthorizedError("Invalid API key");
  const result = await auth.api.verifyApiKey({ body: { key: credential } });
  if (!result.valid || !result.key) {
    const error = result.error as { code?: unknown; details?: unknown } | null;
    if (error?.code === API_KEY_RATE_LIMITED) throw new TooManyRequestsError(retrySecondsOf(error.details));
    throw new UnauthorizedError("Invalid API key");
  }
  const [owner] = await database
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(eq(user.id, result.key.referenceId))
    .limit(1);
  if (!owner) throw new UnauthorizedError("Invalid API key");
  return { kind: "api-key", userId: owner.id, name: owner.name, keyId: result.key.id };
}

async function principalFromSession(auth: Auth, headers: Headers): Promise<Principal | null> {
  const session = await auth.api.getSession({ headers, query: { disableRefresh: true } });
  if (!session) return null;
  return { kind: "session", userId: session.user.id, name: session.user.name };
}

/**
 * Resolves who is calling. An API key, when present, must be valid: a bad key is a 401 rather than a
 * silent fall back to anonymous. Otherwise the session cookie decides, and no cookie means anonymous.
 */
export function resolvePrincipal(database: Database): MiddlewareHandler<AppEnv> {
  return createMiddleware<AppEnv>(async (c, next) => {
    const auth = c.get("auth");
    const credential = readApiKeyCredential(c.req.raw.headers, API_KEY_HEADER);
    c.set(
      "principal",
      credential
        ? await principalFromApiKey(auth, database, credential)
        : await principalFromSession(auth, c.req.raw.headers),
    );
    await next();
  });
}

/** Lets through any caller who is signed in or holds a valid API key. */
export const requireCaller = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get("principal")) throw new UnauthorizedError();
  await next();
});

/** Lets through signed-in users only. API keys cannot manage API keys. */
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  const principal = c.get("principal");
  if (!principal) throw new UnauthorizedError();
  if (principal.kind !== "session") throw new ForbiddenError("This needs a signed-in session, not an API key");
  await next();
});

export function requirePrincipal(principal: Principal | null): Principal {
  if (!principal) throw new UnauthorizedError();
  return principal;
}

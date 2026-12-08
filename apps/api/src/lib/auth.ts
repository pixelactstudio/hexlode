import type { Auth } from "@hexlode/auth";
import { initAuth } from "@hexlode/auth";
import { relationalDb } from "@hexlode/database/client";

import type { Env } from "../env";

function credentials(clientId: string | undefined, clientSecret: string | undefined) {
  return clientId && clientSecret ? { clientId, clientSecret } : undefined;
}

/** The passkey relying party defaults to the host of the first web app, where passkeys are created. */
function passkeyRpIdOf(env: Env): string {
  if (env.PASSKEY_RP_ID) return env.PASSKEY_RP_ID;
  const [firstOrigin] = env.WEB_ORIGINS;
  return firstOrigin ? new URL(firstOrigin).hostname : new URL(env.BETTER_AUTH_URL).hostname;
}

export function createAuth(env: Env): Auth {
  return initAuth({
    database: relationalDb,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: env.WEB_ORIGINS,
    github: credentials(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET),
    google: credentials(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
    passkeyRpId: passkeyRpIdOf(env),
    clientIpHeader: env.CLIENT_IP_HEADER,
    rateLimitEnabled: env.NODE_ENV === "production",
  });
}

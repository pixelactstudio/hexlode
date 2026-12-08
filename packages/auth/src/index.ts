import type { BetterAuthOptions } from "better-auth";
import { apiKey } from "@better-auth/api-key";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

import type { relationalDb } from "@hexlode/database/client";
import {
  account,
  apikey,
  authRateLimit,
  passkey as passkeyTable,
  session,
  user,
  verification,
} from "@hexlode/database/schema";

import {
  API_KEY_MAX_EXPIRY_DAYS,
  API_KEY_NAME_MAX_LENGTH,
  API_KEY_PREFIX,
  API_KEY_RANDOM_LENGTH,
  API_KEY_RATE_LIMIT,
  API_KEY_VISIBLE_START_LENGTH,
} from "./api-keys";
import { authPolicy } from "./auth-policy";
import { RESOLVED_CLIENT_IP_HEADER } from "./client-ip";
import { AUTH_BASE_PATH } from "./constants";

export {
  API_KEY_MAX_EXPIRY_DAYS,
  API_KEY_NAME_MAX_LENGTH,
  API_KEY_PREFIX,
  API_KEY_RATE_LIMIT,
  looksLikeApiKey,
} from "./api-keys";
export { authPolicy, isPublicAuthHttpPath, PUBLIC_AUTH_HTTP_PATHS } from "./auth-policy";
export {
  CLIENT_IP_HEADERS,
  DEFAULT_TRUSTED_PROXIES,
  readClientIp,
  RESOLVED_CLIENT_IP_HEADER,
} from "./client-ip";
export type { ClientIpHeader } from "./client-ip";
export { APIError } from "better-auth";

export { AUTH_BASE_PATH } from "./constants";

/**
 * Session cookies carry no `Domain` attribute, so they stay on the API host (host-only), and they
 * are `Secure` whenever the API is served over https.
 */
const SESSION_LIFETIME_SECONDS = 60 * 60 * 24 * 30;
const SESSION_REFRESH_AFTER_SECONDS = 60 * 60 * 24;

/** The tables the Drizzle adapter reads, keyed by the model names Better Auth uses. */
const AUTH_SCHEMA = { user, session, account, verification, passkey: passkeyTable, apikey, authRateLimit };

export interface OAuthClientCredentials {
  clientId: string;
  clientSecret: string;
}

export interface InitAuthOptions {
  database: typeof relationalDb;
  /** The API's own URL; Better Auth serves under `${baseURL}/api/auth`. */
  baseURL: string;
  secret: string;
  /** Origins of the web apps that call the API with credentials. */
  trustedOrigins: readonly string[];
  github?: OAuthClientCredentials | undefined;
  google?: OAuthClientCredentials | undefined;
  /** The passkey relying party: the web app's host name, which passkeys are bound to. */
  passkeyRpId: string;
  /** Better Auth's own request limits on its HTTP surface. */
  rateLimitEnabled: boolean;
}

function socialProviders(options: InitAuthOptions): NonNullable<BetterAuthOptions["socialProviders"]> {
  return {
    ...(options.github ? { github: { ...options.github } } : {}),
    ...(options.google ? { google: { ...options.google } } : {}),
  };
}

/** The sign-in methods this deployment offers, for the web app to show. */
export function enabledSocialProviders(options: Pick<InitAuthOptions, "github" | "google">): ("github" | "google")[] {
  return [...(options.github ? (["github"] as const) : []), ...(options.google ? (["google"] as const) : [])];
}

export function initAuth(options: InitAuthOptions) {
  const isSecure = new URL(options.baseURL).protocol === "https:";
  return betterAuth({
    appName: "Hexlode",
    baseURL: options.baseURL,
    basePath: AUTH_BASE_PATH,
    secret: options.secret,
    trustedOrigins: [...options.trustedOrigins],
    database: drizzleAdapter(options.database, { provider: "pg", schema: AUTH_SCHEMA }),
    emailAndPassword: { enabled: false },
    socialProviders: socialProviders(options),
    account: {
      // A sign-in with another provider joins the account with the same email only when that
      // provider reports the email verified, so an unverified address cannot take an account over.
      accountLinking: { enabled: true },
    },
    session: {
      expiresIn: SESSION_LIFETIME_SECONDS,
      updateAge: SESSION_REFRESH_AFTER_SECONDS,
    },
    rateLimit: {
      enabled: options.rateLimitEnabled,
      storage: "database",
      modelName: "authRateLimit",
    },
    advanced: {
      useSecureCookies: isSecure,
      // Only the address the API resolved, which it sets after dropping any copy the client sent.
      // Better Auth would otherwise read `x-forwarded-for`, which any client can write.
      ipAddress: { ipAddressHeaders: [RESOLVED_CLIENT_IP_HEADER] },
    },
    telemetry: { enabled: false },
    logger: {
      level: "warn",
      log: (level, message) => {
        const line = JSON.stringify({ level, source: "auth", message });
        if (level === "error") console.error(line);
        else console.warn(line);
      },
    },
    plugins: [
      passkey({
        rpID: options.passkeyRpId,
        rpName: "Hexlode",
        origin: [...options.trustedOrigins],
        authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
      }),
      apiKey({
        defaultPrefix: API_KEY_PREFIX,
        defaultKeyLength: API_KEY_RANDOM_LENGTH,
        requireName: true,
        maximumNameLength: API_KEY_NAME_MAX_LENGTH,
        enableMetadata: false,
        disableKeyHashing: false,
        enableSessionForAPIKeys: false,
        startingCharactersConfig: { shouldStore: true, charactersLength: API_KEY_VISIBLE_START_LENGTH },
        keyExpiration: { defaultExpiresIn: null, minExpiresIn: 1, maxExpiresIn: API_KEY_MAX_EXPIRY_DAYS },
        rateLimit: {
          enabled: true,
          timeWindow: API_KEY_RATE_LIMIT.timeWindowMs,
          maxRequests: API_KEY_RATE_LIMIT.maxRequests,
        },
      }),
      authPolicy(),
    ],
  });
}

export type Auth = ReturnType<typeof initAuth>;

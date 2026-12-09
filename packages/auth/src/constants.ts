/*
 * Values the server and its clients share. This module imports nothing, so browser code can read it
 * through `@hexlode/auth/constants` without loading Better Auth.
 */

/** Where Better Auth's HTTP routes live on the API host. */
export const AUTH_BASE_PATH = "/api/auth";

/** The social sign-in methods the server can offer; each is on only when the API has its keys. */
export const SOCIAL_PROVIDERS = ["github", "google"] as const;

export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];

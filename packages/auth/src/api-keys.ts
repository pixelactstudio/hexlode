/** Every Hexlode API key starts with this, so leaked keys are easy to recognise and scan for. */
export const API_KEY_PREFIX = "hxl_";

/** Random characters after the prefix. */
export const API_KEY_RANDOM_LENGTH = 64;

/** Characters kept in plain text (prefix included) so people can tell their keys apart. */
export const API_KEY_VISIBLE_START_LENGTH = 10;

export const API_KEY_NAME_MAX_LENGTH = 32;

/** Each key may make this many requests per window; Better Auth counts them when it verifies the key. */
export const API_KEY_RATE_LIMIT = {
  timeWindowMs: 60_000,
  maxRequests: 120,
} as const;

export const API_KEY_MAX_EXPIRY_DAYS = 365;

/** Whether a credential looks like a Hexlode API key, before it is verified. */
export function looksLikeApiKey(value: string): boolean {
  return value.startsWith(API_KEY_PREFIX) && value.length === API_KEY_PREFIX.length + API_KEY_RANDOM_LENGTH;
}

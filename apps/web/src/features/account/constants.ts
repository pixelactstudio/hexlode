import type { SocialProvider } from "@hexlode/auth/constants";

export const SOCIAL_PROVIDER_LABELS: Record<SocialProvider, string> = {
  github: "GitHub",
  google: "Google",
};

/** How long a new API key works, in days; null keeps it until it is revoked. */
export const API_KEY_EXPIRY_CHOICES = [
  { value: "never", label: "No expiry", days: null },
  { value: "30", label: "30 days", days: 30 },
  { value: "90", label: "90 days", days: 90 },
  { value: "365", label: "1 year", days: 365 },
] as const;

/** Better Auth puts an error code in the address after a failed social sign-in. */
export const SIGN_IN_ERROR_PATTERN = /^[a-z0-9_]{1,60}$/i;

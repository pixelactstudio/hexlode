import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

const isServer = typeof window === "undefined";

/** An origin such as `https://api.hexlode.app`: no path, no trailing slash. */
const origin = z.url().refine((value) => new URL(value).origin === value, {
  message: "Expected an origin such as https://api.hexlode.app, without a path or a trailing slash",
});

export const env = createEnv({
  server: {
    // Build time only: the Sentry Vite plugin uploads source maps with them.
    SENTRY_AUTH_TOKEN: z.string().min(1).optional(),
    SENTRY_ORG: z.string().min(1).optional(),
    SENTRY_PROJECT: z.string().min(1).optional(),
    HEXLODE_VERSION: z.string().min(1).optional(),
    HEXLODE_ENVIRONMENT: z.string().min(1).optional(),
  },
  clientPrefix: "VITE_",
  client: {
    VITE_POSTHOG_KEY: z.string().min(1).optional(),
    VITE_POSTHOG_HOST: z.url().optional(),
    VITE_SENTRY_DSN: z.url().optional(),
    // The Hexlode API. Without it the Hub, accounts, sign-in and custom nodes from the Hub are off.
    VITE_API_URL: origin.optional(),
  },
  runtimeEnv: isServer ? process.env : import.meta.env,
  isServer,
  skipValidation: isServer && process.env.SKIP_ENV_VALIDATION === "1",
  emptyStringAsUndefined: true,
});

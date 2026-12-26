/** The environment of a build: `vite.config.ts` and `scripts/finish-build.ts` read it, the app does not. */
import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

const optional = z.string().min(1).optional();

export const env = createEnv({
  server: {
    HEXLODE_VERSION: optional,
    HEXLODE_ENVIRONMENT: optional,
    CF_PAGES: optional,
    CF_PAGES_BRANCH: optional,
    CF_PAGES_COMMIT_SHA: optional,
    POSTHOG_CLI_API_KEY: optional,
    POSTHOG_CLI_PROJECT_ID: optional,
  },
  clientPrefix: "VITE_",
  client: {
    VITE_POSTHOG_KEY: optional,
    VITE_POSTHOG_HOST: z.url().optional(),
  },
  runtimeEnv: process.env,
  isServer: true,
  skipValidation: process.env.SKIP_ENV_VALIDATION === "1",
  emptyStringAsUndefined: true,
});

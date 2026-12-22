import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

const isServer = typeof window === "undefined";

export const env = createEnv({
  server: {
    NODE_ENV: z.enum(["development", "test", "production"]).optional(),
    HEXLODE_VERSION: z.string().min(1).optional(),
    HEXLODE_ENVIRONMENT: z.string().min(1).optional(),
  },
  clientPrefix: "VITE_",
  client: {
    VITE_POSTHOG_KEY: z.string().min(1).optional(),
    VITE_POSTHOG_HOST: z.url().optional(),
  },
  runtimeEnv: isServer ? process.env : import.meta.env,
  isServer,
  skipValidation: isServer && process.env.SKIP_ENV_VALIDATION === "1",
  emptyStringAsUndefined: true,
});

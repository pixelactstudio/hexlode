import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

import { authEnv } from "@hexlode/auth/env";
import { env as databaseEnv } from "@hexlode/database/env";

import { COMPOSE_MODELS, DEFAULT_COMPOSE_MODEL, MAX_WEB_ORIGINS, RATE_LIMIT_MAX_PER_MINUTE } from "./constants";

const originSchema = z.url().refine((value) => new URL(value).origin === value, {
  message: "Expected an origin such as https://hexlode.app, without a path or a trailing slash",
});

const webOriginsSchema = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .pipe(z.array(originSchema).min(1).max(MAX_WEB_ORIGINS));

const perMinuteSchema = (fallback: number) =>
  z.coerce.number().int().min(1).max(RATE_LIMIT_MAX_PER_MINUTE).default(fallback);

export const env = createEnv({
  extends: [databaseEnv, authEnv()],
  server: {
    HOST: z.string().min(1).default("0.0.0.0"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(8787),
    WEB_ORIGINS: webOriginsSchema,
    APP_REVISION: z.string().min(1).max(64).default("dev"),
    RATE_LIMIT_PER_IP: perMinuteSchema(300),
    RATE_LIMIT_PER_CALLER: perMinuteSchema(600),
    /** Turns on `POST /v1/compose`. Without it the route answers 404. */
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    COMPOSE_MODEL: z.enum(COMPOSE_MODELS).default(DEFAULT_COMPOSE_MODEL),
    /** Server runs (`POST /v1/runs`) answer 404 unless this is true (ADR 0024). */
    HEXLODE_RUNS_ENABLED: z.stringbool().default(false),
    /** The native engine's Node-API library (`.node`). Runs answer 503 while it is missing. */
    HEXLODE_NAPI_PATH: z.string().min(1).optional(),
    /** The PostHog project key. Unexpected errors and log records go to PostHog; without it, nothing does. */
    POSTHOG_KEY: z.string().min(1).optional(),
    /** The PostHog ingestion host. Defaults to the US host. */
    POSTHOG_HOST: z.url({ protocol: /^https?$/ }).optional(),
  },
  shared: {
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
});

export type Env = typeof env;

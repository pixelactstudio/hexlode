import { COMPOSE_BASE_PATH } from "@hexlode/api-contract/compose/compose.contract";
import { API_KEYS_BASE_PATH } from "@hexlode/api-contract/keys/api-keys.contract";
import { HUB_NODES_BASE_PATH } from "@hexlode/api-contract/hub/hub-nodes.contract";
import { HUB_PIPELINES_BASE_PATH } from "@hexlode/api-contract/hub/hub-pipelines.contract";
import { HUB_NODE_STORED_BYTES_PER_OWNER, HUB_NODE_UPLOADS_PER_USER_PER_DAY } from "@hexlode/api-contract/constants";
import { RUNS_PER_CALLER_PER_HOUR } from "@hexlode/api-contract/runs/runs.constants";
import { RUNS_BASE_PATH } from "@hexlode/api-contract/runs/runs.contract";
import type { Auth } from "@hexlode/auth";
import { AUTH_BASE_PATH } from "@hexlode/auth";
import type { Database } from "@hexlode/database/client";
import { db } from "@hexlode/database/client";
import type { ServerReports } from "@hexlode/server-reports";

import {
  COMPOSE_PROMPTS_PER_USER_PER_DAY,
  HUB_NODE_MAX_CONCURRENT_INSPECTIONS,
  QUOTA_WINDOW_MS,
  RATE_LIMIT_WINDOW_MS,
  RUNS_MAX_CONCURRENT,
  RUNS_MAX_CONCURRENT_PER_CALLER,
  RUNS_RATE_LIMIT_WINDOW_MS,
} from "./constants";
import { env } from "./env";
import { createAuth } from "./lib/auth";
import { createRouter } from "./lib/hono";
import type { Logger } from "./lib/logger";
import { logger as defaultLogger } from "./lib/logger";
import { createPostgresRateLimitStore } from "./lib/postgres-rate-limit-store";
import type { RateLimitStore } from "./lib/rate-limit";
import { createRateLimiter } from "./lib/rate-limit";
import { apiCors, unsafeRequestOriginGuard } from "./middleware/api-origin";
import { requestBodyLimit } from "./middleware/body-limit";
import type { ClientIpSettings } from "./middleware/client-ip";
import { clientIp, withResolvedClientIp } from "./middleware/client-ip";
import { createErrorHandler, notFoundHandler } from "./middleware/error-handler";
import { resolvePrincipal } from "./middleware/principal";
import { rateLimitByCaller, rateLimitByIp } from "./middleware/rate-limit";
import { requestId } from "./middleware/request-id";
import { requestLogger } from "./middleware/request-logger";
import { strictSecureHeaders } from "./middleware/secure-headers";
import { createApiKeyRoutes } from "./modules/api-keys/api-keys.routes";
import { createClaudeComposer } from "./modules/compose/claude-composer";
import { createComposeRoutes } from "./modules/compose/compose.routes";
import type { Composer } from "./modules/compose/composer";
import type { HubNodeSettings } from "./modules/hub-nodes/hub-nodes.routes";
import { createHubNodeRoutes } from "./modules/hub-nodes/hub-nodes.routes";
import { createInspectionSlots } from "./modules/hub-nodes/inspection-slots";
import { createHubPipelineRoutes } from "./modules/hub-pipelines/hub-pipelines.routes";
import { loadNativeEngine } from "./modules/runs/native-engine";
import type { RunsSettings } from "./modules/runs/runs.routes";
import { createRunRoutes } from "./modules/runs/runs.routes";
import { createHealthRoutes } from "./routes/health";
import { mountOpenApi } from "./routes/openapi";

export interface RateLimitSettings {
  perIp: number;
  perCaller: number;
}

interface ComposeSettings {
  /** Null turns compose off. By default it is on when `ANTHROPIC_API_KEY` is set. */
  composer?: Composer | null;
  promptsPerDay?: number;
}

export interface AppOptions {
  database?: Database;
  auth?: Auth;
  rateLimits?: RateLimitSettings;
  rateLimitStore?: RateLimitStore;
  /**
   * The clock rate limit windows and the health check's cache follow; tests fix it so a window
   * boundary cannot split a test.
   */
  now?: () => number;
  logger?: Logger;
  /** Where unexpected errors are reported. The server entry passes PostHog's; tests leave it out. */
  reports?: Pick<ServerReports, "captureException">;
  /** Off in tests, which assert on responses rather than log lines. */
  logRequests?: boolean;
  revision?: string;
  compose?: ComposeSettings;
  /** Server runs; tests enable them and pass their own engine and limits. */
  runs?: Partial<RunsSettings>;
  /** Where the caller's address comes from; tests stand in for a proxy. */
  clientIp?: ClientIpSettings;
  /** Custom node uploads; tests pass their own limits. */
  hubNodes?: Partial<HubNodeSettings>;
}

function defaultComposer(): Composer | null {
  return env.ANTHROPIC_API_KEY
    ? createClaudeComposer({ apiKey: env.ANTHROPIC_API_KEY, model: env.COMPOSE_MODEL })
    : null;
}

export function createApp(options: AppOptions = {}) {
  const database = options.database ?? db;
  const auth = options.auth ?? createAuth(env);
  const logger = options.logger ?? defaultLogger;
  const rateLimits = options.rateLimits ?? { perIp: env.RATE_LIMIT_PER_IP, perCaller: env.RATE_LIMIT_PER_CALLER };
  const rateLimitStore = options.rateLimitStore ?? createPostgresRateLimitStore(database);
  const clock = options.now ? { now: options.now } : {};
  const limiter = createRateLimiter({ store: rateLimitStore, windowMs: RATE_LIMIT_WINDOW_MS, ...clock });
  const quotaLimiter = createRateLimiter({ store: rateLimitStore, windowMs: QUOTA_WINDOW_MS, ...clock });
  const runsLimiter = createRateLimiter({ store: rateLimitStore, windowMs: RUNS_RATE_LIMIT_WINDOW_MS, ...clock });
  const configuredComposer = options.compose?.composer;
  const composer = configuredComposer === undefined ? defaultComposer() : configuredComposer;
  const runs: RunsSettings = {
    // Strictly true: without env validation the raw string "false" would read as on.
    enabled: env.HEXLODE_RUNS_ENABLED === true,
    maxConcurrent: RUNS_MAX_CONCURRENT,
    maxConcurrentPerCaller: RUNS_MAX_CONCURRENT_PER_CALLER,
    perCallerPerHour: RUNS_PER_CALLER_PER_HOUR,
    loadEngine: () => loadNativeEngine(env.HEXLODE_NAPI_PATH, logger),
    ...options.runs,
  };
  const hubNodes: HubNodeSettings = {
    inspections: createInspectionSlots(HUB_NODE_MAX_CONCURRENT_INSPECTIONS),
    uploadsPerDay: HUB_NODE_UPLOADS_PER_USER_PER_DAY,
    storedBytesPerOwner: HUB_NODE_STORED_BYTES_PER_OWNER,
    ...options.hubNodes,
  };
  const revision = options.revision ?? env.APP_REVISION;

  const app = createRouter();

  app.use("*", requestId);
  if (options.logRequests ?? env.NODE_ENV !== "test") app.use("*", requestLogger(logger));
  app.use("*", ...strictSecureHeaders);
  app.use("*", apiCors(env.WEB_ORIGINS));
  app.use("*", unsafeRequestOriginGuard(env.WEB_ORIGINS));
  app.use("*", requestBodyLimit);
  app.use(
    "*",
    clientIp(options.clientIp ?? { header: env.CLIENT_IP_HEADER, trustedProxies: env.CLIENT_IP_TRUSTED_PROXIES }),
  );
  app.use("*", async (c, next) => {
    c.set("auth", auth);
    c.set("principal", null);
    await next();
  });

  app.use(`${AUTH_BASE_PATH}/*`, rateLimitByIp(limiter, rateLimits.perIp));
  app.use("/v1/*", rateLimitByIp(limiter, rateLimits.perIp));
  app.use("/v1/*", resolvePrincipal(database));
  app.use("/v1/*", rateLimitByCaller(limiter, rateLimits.perCaller));

  app.on(["GET", "POST"], `${AUTH_BASE_PATH}/*`, (c) =>
    auth.handler(withResolvedClientIp(c.req.raw, c.get("clientIp"))),
  );

  app.route(HUB_PIPELINES_BASE_PATH, createHubPipelineRoutes(database));
  app.route(HUB_NODES_BASE_PATH, createHubNodeRoutes(database, { settings: hubNodes, quotaLimiter }));
  app.route(API_KEYS_BASE_PATH, createApiKeyRoutes(database));
  app.route(
    COMPOSE_BASE_PATH,
    createComposeRoutes({
      composer,
      quotaLimiter,
      promptsPerDay: options.compose?.promptsPerDay ?? COMPOSE_PROMPTS_PER_USER_PER_DAY,
      logger,
    }),
  );
  app.route(RUNS_BASE_PATH, createRunRoutes({ settings: runs, database, limiter: runsLimiter, logger }));
  app.route("/", createHealthRoutes(database, revision, logger, options.now));
  mountOpenApi(app, revision);

  app.notFound(notFoundHandler);
  app.onError(createErrorHandler(logger, { reports: options.reports, revision }));

  return app;
}

export type App = ReturnType<typeof createApp>;

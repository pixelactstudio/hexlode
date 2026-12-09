import { db, pool } from "@hexlode/database/client";

import { createApp } from "./app";
import {
  QUOTA_WINDOW_MS,
  RATE_LIMIT_LONGEST_WINDOW_MS,
  RATE_LIMIT_SWEEP_INTERVAL_MS,
  RUNS_BODY_MAX_BYTES,
  SERVER_IDLE_TIMEOUT_SECONDS,
  SERVER_MAX_REQUEST_BODY_BYTES,
  SHUTDOWN_GRACE_MS,
} from "./constants";
import { env } from "./env";
import { createLogger, describeError } from "./lib/logger";
import { createPostgresRateLimitStore } from "./lib/postgres-rate-limit-store";
import { createApiReports } from "./lib/reports";

// Unexpected errors and every log line also go to PostHog when POSTHOG_KEY is set.
const reports = createApiReports(env);
const logger = createLogger(reports.log);
const app = createApp({ logger, reports });

const server = Bun.serve({
  hostname: env.HOST,
  port: env.PORT,
  maxRequestBodySize:
    env.HEXLODE_RUNS_ENABLED === true
      ? Math.max(SERVER_MAX_REQUEST_BODY_BYTES, RUNS_BODY_MAX_BYTES)
      : SERVER_MAX_REQUEST_BODY_BYTES,
  idleTimeout: SERVER_IDLE_TIMEOUT_SECONDS,
  fetch: (request, bunServer) => app.fetch(request, { clientAddress: bunServer.requestIP(request)?.address }),
});

logger.info("server_started", { port: server.port ?? env.PORT, revision: env.APP_REVISION });

const rateLimitStore = createPostgresRateLimitStore(db);
const sweep = setInterval(() => {
  const now = Date.now();
  // Request windows (per minute, and per hour for runs) and daily quotas each keep their own window.
  const cutoffs = { requests: new Date(now - RATE_LIMIT_LONGEST_WINDOW_MS), quotas: new Date(now - QUOTA_WINDOW_MS) };
  rateLimitStore.sweep(cutoffs).catch((error: unknown) => {
    logger.warn("rate_limit_sweep_failed", describeError(error));
  });
}, RATE_LIMIT_SWEEP_INTERVAL_MS);

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("server_stopping", { signal });
  clearInterval(sweep);
  const forced = setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS);
  await server.stop();
  await pool.end();
  // The last log lines and exceptions, within the reports' own shutdown timeout.
  await reports.shutdown();
  clearTimeout(forced);
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

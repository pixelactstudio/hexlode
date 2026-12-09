/**
 * The web server's error tracking and logs, sent to the same PostHog project as the browser's
 * events with the same public key and host. Exceptions from requests and server functions go to
 * error tracking, and everything the server writes to its console to PostHog Logs, with file names
 * and paths removed. No IP addresses, cookies, headers, request bodies or user identities are sent.
 * Server-only: the Nitro server entry and the global middleware in `src/start.ts` use it.
 */
import { isNotFound, isRedirect } from "@tanstack/react-router";

import {
  createServerReports,
  flushBeforeExit,
  forwardConsole,
  isClientDisconnect,
  type ExceptionProperties,
  type ServerReports,
  type ServerReportsOptions,
} from "@hexlode/server-reports";

import { env } from "#/env";
import { WEB_SERVER_SERVICE } from "#/features/usage/constants";
import { scrubText } from "#/features/usage/scrub";
import { parsePublicConfig } from "#/features/usage/validators";

/** Builds the reports from an environment holding the browser's PostHog settings. */
export function createWebServerReports(
  environment: Record<string, string | undefined>,
  options: Omit<ServerReportsOptions, "scrubMessage"> = {},
): ServerReports {
  const config = parsePublicConfig(environment);
  return createServerReports(
    {
      key: config.posthogKey,
      host: config.posthogHost,
      service: WEB_SERVER_SERVICE,
      version: config.appVersion,
      environment: config.environment,
    },
    { ...options, scrubMessage: scrubText },
  );
}

let reports: ServerReports | undefined;

/**
 * Starts the reports once, as the server starts: console output goes to PostHog Logs from then on,
 * and the last reports leave before the process stops. Without `VITE_POSTHOG_KEY` it does nothing.
 */
export function startServerReports(): ServerReports {
  if (reports) return reports;
  reports = createWebServerReports({
    VITE_POSTHOG_KEY: env.VITE_POSTHOG_KEY,
    VITE_POSTHOG_HOST: env.VITE_POSTHOG_HOST,
    HEXLODE_VERSION: env.HEXLODE_VERSION,
    HEXLODE_ENVIRONMENT: env.HEXLODE_ENVIRONMENT,
    NODE_ENV: env.NODE_ENV,
  });
  if (reports.enabled) {
    forwardConsole(console, reports.log, { scrub: scrubText });
    flushBeforeExit(reports);
  }
  return reports;
}

/** Redirects and not-found answers are how routes reply, and a disconnect is the browser's doing. */
export function shouldReport(error: unknown) {
  return !isRedirect(error) && !isNotFound(error) && !isClientDisconnect(error);
}

/** Runs `run`, reports what it throws, then throws it again so the framework answers as before. */
export async function reportingErrors<T>(
  target: Pick<ServerReports, "captureException">,
  run: () => T | Promise<T>,
  properties: () => ExceptionProperties,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (shouldReport(error)) target.captureException(error, properties());
    throw error;
  }
}
